// Reads the pipeline's output (<data>/<owner>/<repo>/<n>.collected.json and
// <n>.analysis.json, <data>/issues.json).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { adrFileOf, bucketOf, type Bucket } from '../pipeline/classify.ts'
import { checkIssue, checkReport } from '../pipeline/shape.ts'
import { priorityRank } from '../../factory/src/next.ts'
import {
  ANALYSIS_PROVIDER,
  BOTS,
  CARD_MODEL,
  DATA_DIR,
  DECISION_MARK,
  OWNER,
  REPORT_MODEL,
  REPOS,
} from './config.ts'
import {
  projectKey,
  projectStatuses,
  withProjectStatus,
  withProjectStatusColored,
} from './project.ts'

export { priorityRank }

export { REPOS } from './config.ts'

const dataDir = DATA_DIR

export interface SigChange {
  key: string
  kind: 'func' | 'method' | 'type' | 'field' | 'ifacemethod' | 'const' | 'var'
  name: string
  parent?: string
  exported: boolean
  status: 'added' | 'removed' | 'changed' | 'body'
  base?: string
  head?: string
  headLine?: number
  baseLine?: number
}

export interface FileEntry {
  path: string
  status: string
  additions: number
  deletions: number
  patch: string | null
  baseContent?: string | null
  headContent?: string | null
  sigdiff?: { package: string; changes: SigChange[]; error?: string }
  bucket: Bucket
  role?: 'key' | 'mechanical'
  why?: string
}

export interface Analysis {
  pending?: boolean
  quip?: string
  background?: string
  headline: string
  summary?: string | { label: string; text: string }[]
  keyChanges?: { text?: string; title?: string; detail?: string; files: string[] }[]
  concerns?: {
    severity: 'high' | 'medium' | 'low'
    title: string
    detail: string
    where?: string
  }[]
  files: { path: string; role: 'key' | 'mechanical'; why: string }[]
  signatureNotes: { key: string; note: string }[]
  adr?: { status: string; annotations: { quote: string; kind: string; note: string }[] }
  meta: {
    provider?: string
    model: string
    costUsd?: number
    seconds: number
    generatedAt: string
    headSha?: string
  }
}

export interface Issue {
  relation: string
  number: number
  title: string
  url: string
  state: string
  author: string
  createdAt: string
  labels: string[]
  body: string
  comments: { author: string; createdAt: string; body: string }[]
}

export interface InlineComment {
  id: number
  inReplyTo: number | null
  author: string
  createdAt: string
  path: string
  line: number
  hunk: string
  body: string
}
export type ConversationItem =
  | { kind: 'comment'; author: string; createdAt: string; body: string }
  | {
      kind: 'review'
      id: number
      author: string
      createdAt: string
      state: string
      body: string
      comments: InlineComment[]
    }

export interface Check {
  name: string
  state: string
  url: string
}
export interface PrStatus {
  collectedAt: string
  merged: boolean
  mergedAt: string | null
  mergedBy: string | null
  closed: boolean
  draft: boolean
  mergeable: boolean | null
  mergeableState: string
  checks: Check[]
  review: 'approved' | 'changes requested' | 'none'
  approvedBy: string[]
  changesBy: string[]
  requestedReviewers: string[]
  labels?: string[]
}

export interface TimelineEvent {
  kind: string
  at: string
  actor: string | null
  sha?: string | null
  message?: string
  before?: string | null
  after?: string | null
  label?: string
  color?: string
  reviewer?: string | null
  from?: string
  to?: string
  reason?: string | null
}

export interface Report {
  updatedAt?: string // GitHub's last change to the PR, at collect time
  timeline?: TimelineEvent[]
  box?: { address: string; id: string } | null // the discobox that filed it
  status?: PrStatus
  conversation?: ConversationItem[]
  issue?: Issue | null
  commits: { sha: string; message: string }[]
  url: string
  repo: string
  number: number
  title: string
  body: string
  author: string
  state: string
  draft: boolean
  baseRef: string
  headSha: string
  additions: number
  deletions: number
  createdAt: string
  files: FileEntry[]
  analysis: Analysis
  adrFile?: FileEntry
}

export const repoOf = (short: string) => REPOS.find((r) => r.endsWith('/' + short)) ?? null
export const prKey = (repo: string, n: number) => `${repo}#${n}`
export const prHref = (r: { repo: string; number: number }) =>
  `/pr/${r.repo.split('/')[1]}/${r.number}`
const repoDir = (repo: string) => join(dataDir, repo)

// Every collected PR, newest first.
export function listReports(): Report[] {
  const out: Report[] = []
  for (const repo of REPOS) {
    if (!existsSync(repoDir(repo))) continue
    for (const f of readdirSync(repoDir(repo))) {
      const m = f.match(/^(\d+)\.collected\.json$/)
      if (m) {
        const r = loadReport(repo, Number(m[1]))
        if (r) out.push(r)
      }
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export const isLive = (r: Report) => !r.status || (!r.status.merged && !r.status.closed)

// The analysis is optional: until the AI has run (it runs when someone opens
// the report) the page shows its facts and a placeholder.
export function loadReport(repo: string, n: number): Report | null {
  const cp = join(repoDir(repo), `${n}.collected.json`)
  const ap = join(repoDir(repo), `${n}.analysis.json`)
  if (!existsSync(cp)) return null
  let c: any
  try {
    c = readJson(cp)
  } catch {
    return null // being written
  }
  // A stored analysis that doesn't have the shape the pages read counts as
  // missing: that report shows as pending, and every other page is unharmed.
  let analysis: Analysis
  let stored: Analysis | null = null
  try {
    stored = checkReport(readJson(ap)) as Analysis | null
  } catch {}
  if (stored) analysis = stored
  else {
    analysis = {
      pending: true,
      headline: '',
      files: [],
      signatureNotes: [],
      meta: { model: '', costUsd: 0, seconds: 0, generatedAt: '' },
    }
  }
  const roles = new Map(analysis.files.map((f) => [f.path, f]))
  const files: FileEntry[] = c.files.map((f: any) => ({
    ...f,
    bucket: bucketOf(f.path),
    role: roles.get(f.path)?.role ?? (bucketOf(f.path) === 'code' ? 'key' : undefined),
    why: roles.get(f.path)?.why,
  }))
  const report: Report = {
    ...c,
    ...projectLabels(repo, c),
    files,
    analysis,
    adrFile: adrFileOf(files),
    box: boxOf(c.body ?? ''),
  }
  applyApprovalNow(report)
  return report
}

// A PR's and its issue's labels with their Factory project Status laid over
// them, while the project is the source of status (app/project.ts): what
// "in review", "blocked" and "waiting on you" read below. New objects: the
// parsed file is cached.
function projectLabels(repo: string, c: any): Pick<Report, 'status' | 'issue'> | {} {
  const p = projectStatuses()
  if (!p) return {}
  return {
    ...(c.status
      ? {
          status: {
            ...c.status,
            labels: withProjectStatus(c.status.labels ?? [], p[projectKey(repo, c.number)]),
          },
        }
      : {}),
    ...(c.issue
      ? {
          issue: {
            ...c.issue,
            labels: withProjectStatus(c.issue.labels ?? [], p[projectKey(repo, c.issue.number)]),
          },
        }
      : {}),
  }
}

// The analysis is missing, or was written for an older head commit.
export const needsAnalysis = (r: Report) =>
  !!r.analysis.pending ||
  r.analysis.meta?.headSha !== r.headSha ||
  r.analysis.meta?.provider !== ANALYSIS_PROVIDER ||
  r.analysis.meta?.model !== REPORT_MODEL

export const fileAnchor = (path: string) => 'f-' + path.replace(/[^A-Za-z0-9]+/g, '-')

// The order files are shown everywhere: behaviour code, mechanical code, tests, docs, skills, ci/build.
export function orderedFiles(r: Report): FileEntry[] {
  const rank = (f: FileEntry) =>
    f.bucket === 'code'
      ? f.role === 'mechanical'
        ? 1
        : 0
      : f.bucket === 'tests'
        ? 2
        : f.bucket === 'docs'
          ? 3
          : f.bucket === 'skills'
            ? 4
            : 5
  return [...r.files].sort((a, b) => rank(a) - rank(b))
}

const BAD_CHECK = new Set(['failure', 'cancelled', 'timed_out', 'action_required'])

// Ready to merge: not a draft, in review (status/in-review on the PR or on its
// linked issue: the label, or its Factory project Status, app/project.ts), every check green (skipped is fine, running is
// not), and GitHub calls it cleanly mergeable. Otherwise, the first reason not.
export function readiness(r: Report): { ready: boolean; why: string } {
  const st = r.status
  if (!st) return { ready: false, why: 'no status' }
  if (st.merged) return { ready: false, why: 'merged' }
  if (st.closed) return { ready: false, why: 'closed' }
  if (st.draft) return { ready: false, why: 'draft' }
  const failing = st.checks.filter((c) => BAD_CHECK.has(c.state)).length
  if (failing) return { ready: false, why: `${failing} check${failing > 1 ? 's' : ''} failing` }
  if (st.checks.some((c) => c.state === 'pending')) return { ready: false, why: 'checks running' }
  if (st.mergeable === false || st.mergeableState === 'dirty')
    return { ready: false, why: 'conflicts' }
  if (st.mergeableState === 'behind') return { ready: false, why: 'behind base' }
  const inReview = [...(st.labels ?? []), ...(r.issue?.labels ?? [])].includes('status/in-review')
  if (!inReview) return { ready: false, why: 'not in review' }
  if (st.mergeableState !== 'clean')
    return {
      ready: false,
      why: st.mergeableState === 'blocked' ? 'blocked' : `mergeability ${st.mergeableState}`,
    }
  return { ready: true, why: 'ready to merge' }
}

// Where a ready PR is in the hand-off to the merge bot (the merge-queue
// skill: it merges an approved, green, conflict-free PR within minutes): it
// needs an approval, or it's approved and the bot has it.
export type Stage = 'ready' | 'approved' | null
export function stage(r: Report): Stage {
  // An approval stands on its own, whatever the checks are doing (a new
  // commit re-runs them); "ready" needs everything green.
  if (!r.status || r.status.merged || r.status.closed) return null
  // An approval the merge bot asked to be renewed (the head changed code that
  // runs) doesn't stand: the PR waits on the owner again (owner, 2026-12-07).
  if (isApproved(r) && !needsReapproval(r)) return 'approved'
  return readiness(r).ready ? 'ready' : null
}

// Open and draft PRs: those needing approval first (they're what can be acted
// on), then approved, then the rest; within the green-check stages by merge
// score, then oldest first, so old PRs aren't starved (owner, 2026-12-05).
export function liveReports(): Report[] {
  const live = listReports().filter(isLive)
  const ORDER: Record<string, number> = { ready: 0, approved: 1 }
  const rank = (r: Report) => ORDER[stage(r) ?? ''] ?? 3
  // Green-check PRs: highest merge score first within each stage; unscored last.
  const score = (r: Report) => (stage(r) ? (mergeScoreOf(r)?.score ?? -1) : 0)
  return [...live].sort(
    (a, b) => rank(a) - rank(b) || score(b) - score(a) || a.createdAt.localeCompare(b.createdAt),
  )
}

// The discobox that filed a PR: the last discobox:// address in its body (the
// footer every worker ends its PR description with).
export function boxOf(body: string): { address: string; id: string } | null {
  const all = body.match(/discobox:\/\/[^\s`<)"']+/g)
  if (!all) return null
  const address = all[all.length - 1]
  return { address, id: address.match(/sbx_[a-z0-9]+/)?.[0] ?? address.split('/').pop()! }
}

// A fingerprint of what a page was drawn from, so an open page can tell it's
// behind (after a dropped event stream, a sleeping tab) and reload.
export const reportVersion = (r: Report) =>
  `${r.headSha}|${r.status?.collectedAt ?? ''}|${r.analysis.meta.generatedAt}`
export function listVersion(
  rs: Report[],
  is: { repo: string; number: number; updatedAt: string }[] = [],
): string {
  let h = 0
  for (const ch of [
    ...rs.map((r) => prKey(r.repo, r.number) + '=' + reportVersion(r)),
    ...is.map((i) => `${i.repo}#i${i.number}=${i.updatedAt}`),
  ].join(';'))
    h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0
  return (h >>> 0).toString(36)
}

// The merge-score box's assessment: the latest PR comment that starts
// "**Merge score** at `<sha>`: **NN/100 · verdict** (concern: …)", as
// worker-skills/pr-review/SKILL.md writes it, posted by the bot account
// (dashboard/REVIEW.md). Anyone else's comment in that form is ignored.
export interface MergeScore {
  score: number
  verdict: string
  concern: string | null
  sha: string
  at: string
  author: string
  body: string // the rest of the message, without its header, advisory line and footer
}
export function mergeScoreOf(r: Report): MergeScore | null {
  const items = (r.conversation ?? []).filter(
    (c) =>
      c.kind === 'comment' && BOTS.includes(c.author) && /^\s*\*\*Merge score\*\*/i.test(c.body),
  )
  const c = items[items.length - 1]
  if (!c) return null
  const m = c.body.match(
    /^\s*\*\*Merge score\*\*\s+at\s+`([0-9a-f]+)`:\s*\*\*(\d+)\s*\/\s*100\s*[·-]?\s*([^*]*)\*\*(?:\s*\(concern:\s*([^)]+)\))?/i,
  )
  if (!m) return null
  const body = c.body
    .slice(m[0].length)
    .replace(/<sub>\s*From[\s\S]*?<\/sub>\s*$/i, '')
    .replace(/^Advisory, from (?:the merge-score|a pr-review) box.*$/im, '')
    .trim()
  return {
    sha: m[1],
    score: Number(m[2]),
    verdict: m[3].trim(),
    concern: m[4]?.trim() ?? null,
    at: c.createdAt,
    author: c.author,
    body,
  }
}

// What a pr-review box suggested the owner look at (worker-skills/pr-review
// §7): its "Your review guide" entries, its draft findings and the files it
// says need no review, each tied to the PR's changed files. Read from the
// Merge score comment's body; null when it has none of these sections (an
// older merge-score comment).
export interface ReviewGuide {
  guide: { n: number; paths: string[]; text: string }[]
  findings: { id: string; paths: string[]; text: string }[]
  skip: string[]
}
export function reviewGuideOf(ms: MergeScore, changed: string[]): ReviewGuide | null {
  const known = new Set(changed)
  // `path`, `path:12` or `path:12-20`, kept when it names a changed file.
  const pathsIn = (text: string) => {
    const out: string[] = []
    for (const m of text.matchAll(/`([^`\s]+?)(?::\d+(?:-\d+)?)?`/g)) {
      let p: string | undefined = m[1]
      // A long path shortened with "…" (`docs/adr/26-11-24-684-…md`): the one
      // changed file it can only mean.
      if (!known.has(p) && p.includes('…')) {
        const [head, tail] = p.split('…', 2) as [string, string]
        const hits = changed.filter((c) => c.startsWith(head) && c.endsWith(tail))
        p = hits.length === 1 ? hits[0] : undefined
      }
      if (p && known.has(p) && !out.includes(p)) out.push(p)
    }
    return out
  }
  // The body split at its bold section headers: **Header** or **Header:**.
  const sections = new Map<string, string>()
  let name = ''
  for (const line of ms.body.split('\n')) {
    const h = /^\*\*([^*]+?):?\*\*:?(.*)$/.exec(line.trim())
    if (h) {
      name = h[1]
        .replace(/\s*\(.*\)\s*$/, '')
        .trim()
        .toLowerCase()
      sections.set(name, h[2].trim() ? h[2].trim() + '\n' : '')
      continue
    }
    if (name) sections.set(name, (sections.get(name) ?? '') + line + '\n')
  }
  // Top-level items: a line starting "1." or "- ", with the lines under it.
  const items = (text = '') => {
    const out: string[] = []
    for (const line of text.split('\n')) {
      if (/^(\d+\.|-)\s/.test(line)) out.push(line.replace(/^(\d+\.|-)\s+/, ''))
      else if (out.length && /^\s+\S/.test(line)) out[out.length - 1] += '\n' + line.trim()
    }
    return out
  }
  const guide = items(sections.get('your review guide')).map((text, i) => ({
    n: i + 1,
    paths: pathsIn(text),
    text,
  }))
  const findings = items(sections.get('draft findings')).flatMap((text) => {
    const id = /^\*\*(F\d+)\*\*/.exec(text)?.[1]
    return id ? [{ id, paths: pathsIn(text), text: text.replace(/^\*\*F\d+\*\*\s*/, '') }] : []
  })
  const skip = pathsIn(sections.get('not for your review') ?? '').filter(
    (p) => !guide.some((g) => g.paths.includes(p)) && !findings.some((f) => f.paths.includes(p)),
  )
  if (!guide.length && !findings.length && !skip.length) return null
  return { guide, findings, skip }
}

/** The files the review suggests looking at: guide entries and findings, in their order. */
export const suggestedFiles = (g: ReviewGuide): string[] => [
  ...new Set([...g.guide.flatMap((e) => e.paths), ...g.findings.flatMap((f) => f.paths)]),
]

// An approval made from this page, recorded the moment GitHub accepted it,
// until a collect shows it in GitHub's data (or 15 minutes pass).
const approvedNow: Map<string, { login: string; at: number }> = new Map()
export function recordApproval(repo: string, n: number, login: string) {
  approvedNow.set(prKey(repo, n), { login, at: Date.now() })
}
function applyApprovalNow(r: Report) {
  const key = prKey(r.repo, r.number)
  const a = approvedNow.get(key)
  if (!a || !r.status) return
  if (Date.now() - a.at > 15 * 60_000 || r.status.approvedBy.includes(a.login)) {
    approvedNow.delete(key)
    return
  }
  r.status = { ...r.status, review: 'approved', approvedBy: [...r.status.approvedBy, a.login] }
}

// Approved by the owner: off the main list, since the merge bot takes it from
// here. Only the owner's approval counts, as it does for the merge bot: on a
// public repository anyone can leave an approving review, and a stranger's
// must not move a PR out of "Ready for approval" (dashboard/REVIEW.md).
export const isApproved = (r: Report) => !!r.status?.approvedBy.includes(OWNER)
const ownerApproval = (c: ConversationItem) =>
  c.kind === 'review' && c.author === OWNER && c.state === 'APPROVED'

// --- issues waiting on the owner (needs-decision / needs-input, no PR) -------

export interface WaitingIssue {
  repo: string
  number: number
  title: string
  url: string
  createdAt: string
  updatedAt: string
  author: string
  body: string
  labels: { name: string; color: string }[]
  comments: { author: string; body: string; createdAt: string }[]
  timeline: (TimelineEvent & {
    ref?: { kind: string; number: number; title: string; url: string }
  })[]
  analysis: {
    quip?: string
    summary?: { label: string; text: string }[]
    background?: string
    decision?: Decision
    input?: InputAsk
    meta?: { generatedAt: string; mark: string; provider?: string; model: string; costUsd?: number }
  } | null
}

export const issueKey = (repo: string, n: number) => `${repo}#i${n}`
export const issueHref = (i: { repo: string; number: number }) =>
  `/issue/${i.repo.split('/')[1]}/${i.number}`
export const issueNeeds = (i: WaitingIssue) =>
  [
    i.labels.some((l) => l.name === 'status/needs-decision') && 'decision',
    i.labels.some((l) => l.name === 'status/needs-input') && 'input',
  ].filter(Boolean) as string[]

export function listIssues(): WaitingIssue[] {
  let raw: any
  try {
    raw = readJson(join(dataDir, 'issues.json'))
  } catch {
    return []
  }
  const p = projectStatuses()
  return (raw.issues as WaitingIssue[])
    .filter((i) => REPOS.includes(i.repo))
    .map((i) =>
      p ? { ...i, labels: withProjectStatusColored(i.labels, p[projectKey(i.repo, i.number)]) } : i,
    )
    .map((i) => {
      let analysis = null
      try {
        analysis = checkIssue(
          readJson(join(dataDir, i.repo, `issue-${i.number}.analysis.json`)),
        ) as WaitingIssue['analysis']
      } catch {}
      return { ...i, analysis }
    })
    .sort(
      (a, b) =>
        priorityRank(a.labels.map((l) => l.name)) - priorityRank(b.labels.map((l) => l.name)) ||
        b.updatedAt.localeCompare(a.updatedAt),
    )
}
export const loadIssue = (repo: string, n: number) =>
  listIssues().find((i) => i.repo === repo && i.number === n) ?? null
// The summary is missing, or older than the issue's last change.
export const issueNeedsAnalysis = (i: WaitingIssue) =>
  !i.analysis ||
  i.analysis.meta?.mark !== i.updatedAt ||
  (issueNeeds(i).includes('decision') && !(i.analysis as any).decision) ||
  (issueNeeds(i).includes('input') && !(i.analysis as any).input) ||
  i.analysis.meta?.provider !== ANALYSIS_PROVIDER ||
  i.analysis.meta?.model !== (issueNeeds(i).length ? CARD_MODEL : REPORT_MODEL)
export const issueVersion = (i: WaitingIssue) =>
  `${i.updatedAt}|${i.analysis?.meta?.generatedAt ?? ''}`

// Parsed data files, kept until the file changes on disk (by mtime and size):
// re-parsing every collected PR (they hold whole file contents) on each
// request cost ~0.6 s.
const jsonCache: Map<string, { stamp: string; value: any }> = new Map()
export function readJson(path: string): any {
  const st = statSync(path)
  const stamp = `${st.mtimeMs}:${st.size}`
  const hit = jsonCache.get(path)
  if (hit && hit.stamp === stamp) return hit.value
  const value = JSON.parse(readFileSync(path, 'utf8'))
  jsonCache.set(path, { stamp, value })
  return value
}

// An approval of a commit other than the PR's head is stale: it was given to
// different code. Reviews record the commit they were made at; for data
// collected before they did, fall back to comparing times.
export function approvalStale(r: Report): boolean {
  if (!isApproved(r)) return false
  const approvals = (r.conversation ?? []).filter(ownerApproval) as any[]
  if (!approvals.length) return false
  const latest = approvals.reduce((a, b) => (a.createdAt > b.createdAt ? a : b))
  if (latest.commitId) return latest.commitId !== r.headSha
  const pushes = (r.timeline ?? [])
    .filter((e) => e.kind === 'HeadRefForcePushedEvent' || e.kind === 'PullRequestCommit')
    .map((e) => e.at)
  return pushes.length > 0 && latest.createdAt < pushes.sort().at(-1)!
}

// Waiting on someone outside: status/waiting-external (the label, or Waiting
// external in the Factory project), on a PR or on the issue it links, or on an
// issue. Nothing to do here until it moves.
export const WAITING_EXTERNAL = 'status/waiting-external'
export const prExternallyBlocked = (r: Report) =>
  [...(r.status?.labels ?? []), ...(r.issue?.labels ?? [])].includes(WAITING_EXTERNAL)
export const issueExternallyBlocked = (i: WaitingIssue) =>
  i.labels.some((l) => l.name === WAITING_EXTERNAL)

/**
 * A PR whose issue, or the PR itself, is `status/blocked` (owner, 2026-12-12:
 * "in our dashboard can we have a section for blocked? so we know which
 * ones are blocked"). The heartbeat's pr-status rule puts the issue's status
 * on its PR.
 */
export const prBlocked = (r: Report) =>
  [...(r.status?.labels ?? []), ...(r.issue?.labels ?? [])].some(
    (l) => l === 'status/blocked' || l === 'status/paused',
  )

/**
 * A PR waiting on the owner's input or decision: it or its issue says
 * needs-input or needs-decision (the heartbeat's pr-status rule mirrors the
 * issue's onto the PR). It goes with the issues waiting on you, not Open
 * (owner, 2026-12-12: Open is "anything that is effectively open, but not
 * blocked, not ready: the left over unexplained group").
 */
export const prNeedsOwner = (r: Report) =>
  [...(r.status?.labels ?? []), ...(r.issue?.labels ?? [])].some(
    (l) => l === 'status/needs-input' || l === 'status/needs-decision',
  )

// Why the merge bot (worker-skills/merge-queue) isn't merging an approved PR,
// from what it leaves on the PR: the needs-rebase label on a conflict, or its
// "Merge bot: re-approve at <head>" comment (worker-skills/merge-queue/
// merge-bot writes both, the comment as the owner, whose credential it holds;
// dashboard/REVIEW.md) when the head changed code that
// runs since the approval (and no approval has come since). Null when it has
// said nothing that still stands.
export const NEEDS_REBASE = 'needs-rebase'
export function mergeBotHold(r: Report): string | null {
  if (!r.status || r.status.merged || r.status.closed) return null
  if ((r.status.labels ?? []).includes(NEEDS_REBASE)) return 'needs a rebase'
  const conv = r.conversation ?? []
  const asked = conv
    .filter(
      (c) =>
        c.kind === 'comment' &&
        c.author === OWNER &&
        c.body.includes(`Merge bot: re-approve at ${r.headSha.slice(0, 7)}`),
    )
    .at(-1)
  if (!asked) return null
  const approvedSince = conv.some((c) => ownerApproval(c) && c.createdAt > asked.createdAt)
  return approvedSince ? null : 'asks for a re-approval at the head'
}

/** The merge bot asked for a re-approval at the head, and none has come since. */
export const needsReapproval = (r: Report) =>
  mergeBotHold(r) === 'asks for a re-approval at the head'

/** Approved by the owner, and the approval still stands for the merge bot. */
export const approvalHolds = (r: Report) => isApproved(r) && !needsReapproval(r)

export interface Decision {
  question: string
  context: string
  options: { title: string; detail: string }[]
  recommended: number
  why?: string
}

// A decision answered from this page: the issue's latest comment is the one
// the owner posted from it (it carries this marker) and nothing has happened
// since. Anyone's reply or a label change after it brings the issue back; the
// marker in anyone else's comment counts for nothing.
export function isAnswered(i: WaitingIssue): boolean {
  const last = i.comments.at(-1)
  if (!last || last.author !== OWNER || !last.body.includes(DECISION_MARK)) return false
  return !i.timeline.some((e) => e.at > last.createdAt)
}

export interface InputAsk {
  question: string
  context: string
  asks: string[]
  drafts: { title: string; reply: string }[]
}
