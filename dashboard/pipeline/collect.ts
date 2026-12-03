// collect.ts <pr-url>: fetch a PR's metadata, files, patches and the Go
// signature diff of every changed .go file into <data>/<owner>/<repo>/<n>.collected.json.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DATA_DIR, SIGDIFF } from '../app/config.ts'
import { repoCheckout } from './repo-cache.ts'
import { writeFileAtomic } from './write.ts'

const url = process.argv[2]
const m = url.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/)
if (!m) throw new Error('want https://github.com/<owner>/<repo>/pull/<n>')
const [, repo, num] = m

const gh = (path: string, raw = false): any => {
  const args = ['api', path]
  if (raw) args.push('-H', 'Accept: application/vnd.github.raw')
  const out = execFileSync('gh', args, { maxBuffer: 256 << 20 }).toString()
  return raw ? out : JSON.parse(out)
}
// Page by hand: gh --paginate follows GitHub's Link headers, which name the
// repository by id (repositories/<id>/...), a path the GitHub routes it is bound to never name.
const ghPaged = (path: string): any[] => {
  const out: any[] = []
  for (let page = 1; page < 50; page++) {
    const items = gh(`${path}${path.includes('?') ? '&' : '?'}page=${page}`)
    out.push(...items)
    if (items.length < 100) break
  }
  return out
}

const pr = gh(`repos/${repo}/pulls/${num}`)

// The REST allowance is shared with every other worker: when the head commit
// hasn't moved since the last collect, the files, patches, contents, commits
// and merge base can't have changed either, so reuse them and fetch only what
// moves on its own (state, checks, reviews, comments, the linked issue).
const prevPath = join(DATA_DIR, repo, `${num}.collected.json`)
let prev: any = null
try {
  prev = JSON.parse(readFileSync(prevPath, 'utf8'))
} catch {}
const same = prev && prev.headSha === pr.head.sha && prev.files && prev.mergeBase
const mergeBase: string = same
  ? prev.mergeBase
  : gh(`repos/${repo}/compare/${pr.base.sha}...${pr.head.sha}`).merge_base_commit.sha
const files = same ? [] : ghPaged(`repos/${repo}/pulls/${num}/files?per_page=100`)
const commits = same
  ? prev.commits.map((c: any) => ({ sha: c.sha, commit: { message: c.message } }))
  : ghPaged(`repos/${repo}/pulls/${num}/commits?per_page=100`)

// Go files for sigdiff go in a temporary directory, made on the first one
// and removed once the files are read.
let tmp: string | null = null
const content = (path: string, ref: string): string | null => {
  try {
    return gh(
      `repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}?ref=${ref}`,
      true,
    )
  } catch {
    return null
  }
}

let out: any[]
try {
  out = same
    ? prev.files
    : files.map((f: any, i: number) => {
        const entry: any = {
          path: f.filename,
          previousPath: f.previous_filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          patch: f.patch ?? null,
        }
        const b =
          f.status === 'added' ? null : content(f.previous_filename ?? f.filename, mergeBase)
        const h = f.status === 'removed' ? null : content(f.filename, pr.head.sha)
        // Text only: skip anything that looks binary or huge.
        const text = (s: string | null) =>
          s != null && s.length < 2_000_000 && !s.includes('\u0000') ? s : null
        entry.baseContent = text(b)
        entry.headContent = text(h)
        if (f.filename.endsWith('.go') && existsSync(SIGDIFF)) {
          tmp ??= mkdtempSync(join(tmpdir(), 'dashboard-collect-'))
          const bp = join(tmp, `${i}.base.go`),
            hp = join(tmp, `${i}.head.go`)
          if (b != null) writeFileSync(bp, b)
          if (h != null) writeFileSync(hp, h)
          entry.sigdiff = JSON.parse(
            execFileSync(SIGDIFF, [b != null ? bp : '-', h != null ? hp : '-'], {
              maxBuffer: 256 << 20,
            }).toString(),
          )
        }
        return entry
      })
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
}

// The issue the PR closes, else the one it says it is part of, else the first it names.
function linkedIssue(body: string) {
  const tries: [RegExp, string][] = [
    [/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i, 'closes'],
    [/\b(?:part of|refs?|for|implements)\s+#(\d+)/i, 'part of'],
    [/#(\d+)/, 'mentions'],
  ]
  for (const [re, relation] of tries) {
    const m = body.match(re)
    if (!m) continue
    try {
      const is = gh(`repos/${repo}/issues/${m[1]}`)
      if (is.pull_request) continue
      const comments = ghPaged(`repos/${repo}/issues/${m[1]}/comments?per_page=100`)
      return {
        relation,
        number: is.number,
        title: is.title,
        url: is.html_url,
        state: is.state,
        author: is.user.login,
        createdAt: is.created_at,
        labels: is.labels.map((l: any) => l.name),
        body: is.body ?? '',
        comments: comments.map((c: any) => ({
          author: c.user.login,
          createdAt: c.created_at,
          body: c.body ?? '',
        })),
      }
    } catch {}
  }
  return null
}

// The PR's whole conversation: comments, reviews, and inline review comments.
const prComments = ghPaged(`repos/${repo}/issues/${num}/comments?per_page=100`).map((c: any) => ({
  kind: 'comment',
  author: c.user.login,
  createdAt: c.created_at,
  body: c.body ?? '',
}))
const inline = ghPaged(`repos/${repo}/pulls/${num}/comments?per_page=100`)
const reviews = ghPaged(`repos/${repo}/pulls/${num}/reviews?per_page=100`).map((r: any) => ({
  kind: 'review',
  id: r.id,
  author: r.user.login,
  createdAt: r.submitted_at,
  state: r.state,
  commitId: r.commit_id ?? null,
  body: r.body ?? '',
  comments: inline
    .filter((c: any) => c.pull_request_review_id === r.id)
    .map((c: any) => ({
      id: c.id,
      inReplyTo: c.in_reply_to_id ?? null,
      author: c.user.login,
      createdAt: c.created_at,
      path: c.path,
      line: c.line ?? c.original_line,
      hunk: c.diff_hunk,
      body: c.body ?? '',
    })),
}))
const conversation = [...prComments, ...reviews].sort((a: any, b: any) =>
  a.createdAt.localeCompare(b.createdAt),
)

// Merge, check and review state: these change by the minute, so `npm run
// refresh` re-collects them without running the AI again.
function mergeState() {
  let p = pr
  // GitHub computes mergeability lazily: ask again once if it says null.
  if (!p.merged && p.mergeable == null) {
    execFileSync('sleep', ['2'])
    p = gh(`repos/${repo}/pulls/${num}`)
  }
  const runs = gh(`repos/${repo}/commits/${p.head.sha}/check-runs?per_page=100`).check_runs.map(
    (r: any) => ({
      name: r.name,
      state: r.status !== 'completed' ? 'pending' : r.conclusion, // success, failure, skipped, cancelled, neutral, timed_out, action_required
      url: r.html_url,
    }),
  )
  const statuses = gh(`repos/${repo}/commits/${p.head.sha}/status`).statuses.map((s: any) => ({
    name: s.context,
    state: s.state === 'error' ? 'failure' : s.state, // success, failure, pending
    url: s.target_url,
  }))
  // Each reviewer's latest decisive review stands.
  const latest = new Map<string, string>()
  for (const r of reviews)
    if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED' || r.state === 'DISMISSED')
      latest.set(r.author, r.state)
  const approvedBy = [...latest].filter(([, s]) => s === 'APPROVED').map(([a]) => a)
  const changesBy = [...latest].filter(([, s]) => s === 'CHANGES_REQUESTED').map(([a]) => a)
  return {
    collectedAt: new Date().toISOString(),
    merged: !!p.merged,
    mergedAt: p.merged_at,
    mergedBy: p.merged_by?.login ?? null,
    closed: p.state === 'closed' && !p.merged,
    draft: !!p.draft,
    mergeable: p.mergeable, // true, false (conflicts) or null (unknown)
    mergeableState: p.mergeable_state, // clean, blocked, behind, dirty, unstable, has_hooks, unknown
    checks: [...runs, ...statuses],
    review: changesBy.length ? 'changes requested' : approvedBy.length ? 'approved' : 'none',
    approvedBy,
    changesBy,
    requestedReviewers: (p.requested_reviewers ?? []).map((u: any) => u.login),
    labels: (p.labels ?? []).map((l: any) => l.name),
  }
}

// The PR's timeline events (commits, force-pushes, labels, draft/ready,
// renames, review requests, merge queue, merge/close), from GraphQL: one
// query of ~1 point, from GraphQL's own allowance rather than the shared REST
// one. Comments and reviews come from the conversation above.
function timeline() {
  const query = readFileSync(new URL('timeline.graphql', import.meta.url), 'utf8')
  const [owner, name] = repo.split('/')
  const out: any[] = []
  let after: string | null = null
  for (let page = 0; page < 10; page++) {
    const args = [
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `name=${name}`,
      '-F',
      `n=${num}`,
    ]
    if (after) args.push('-f', `after=${after}`)
    let res: any
    try {
      res = JSON.parse(execFileSync('gh', args, { maxBuffer: 64 << 20 }).toString())
    } catch {
      return prev?.timeline ?? [] // keep the last good timeline rather than none
    }
    const items = res.data.repository.pullRequest.timelineItems
    for (const n of items.nodes) {
      const at = n.createdAt ?? n.commit?.committedDate
      const actor =
        n.actor?.login ?? n.commit?.author?.user?.login ?? n.commit?.author?.name ?? null
      const ev: any = { kind: n.__typename, at, actor }
      if (n.__typename === 'PullRequestCommit')
        Object.assign(ev, { sha: n.commit.oid, message: n.commit.messageHeadline })
      if (n.__typename === 'HeadRefForcePushedEvent')
        Object.assign(ev, {
          before: n.beforeCommit?.oid ?? null,
          after: n.afterCommit?.oid ?? null,
        })
      if (n.label) Object.assign(ev, { label: n.label.name, color: n.label.color })
      if (n.__typename === 'ReviewRequestedEvent') ev.reviewer = n.requestedReviewer?.login ?? null
      if (n.__typename === 'RenamedTitleEvent')
        Object.assign(ev, { from: n.previousTitle, to: n.currentTitle })
      if (n.__typename === 'MergedEvent') ev.sha = n.commit?.oid ?? null
      if (n.__typename === 'RemovedFromMergeQueueEvent') ev.reason = n.reason ?? null
      out.push(ev)
    }
    if (!items.pageInfo.hasNextPage) break
    after = items.pageInfo.endCursor
  }
  return out
}

const collected = {
  timeline: timeline(),
  status: mergeState(),
  conversation,
  issue: linkedIssue(pr.body ?? ''),
  url,
  repo,
  number: Number(num),
  title: pr.title,
  body: pr.body ?? '',
  author: pr.user.login,
  state: pr.merged_at ? 'merged' : pr.state,
  draft: pr.draft,
  baseRef: pr.base.ref,
  headSha: pr.head.sha,
  updatedAt: pr.updated_at, // GitHub's last change to the PR: labels, edits, state, pushes
  mergeBase,
  additions: pr.additions,
  deletions: pr.deletions,
  createdAt: pr.created_at,
  commits: commits.map((c: any) => ({ sha: c.sha, message: c.commit.message })),
  files: out,
}
const destDir = join(DATA_DIR, repo)
mkdirSync(destDir, { recursive: true })
const dest = join(destDir, `${num}.collected.json`)
writeFileAtomic(dest, JSON.stringify(collected, null, 2))
// Keep the repository's checkout current: ADR ids in the report link from it.
repoCheckout(repo)
console.log(`collected ${out.length} files${same ? ' (reused: head unchanged)' : ''} → ${dest}`)
