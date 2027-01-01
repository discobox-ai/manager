// Rebuilds one case from GitHub: the code at the commit, the change, and the
// PR and issue text as they stood then. Nothing from the answer key goes in.
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runOk } from '../../../factory/src/exec.ts'
import type { Case } from './dataset.ts'
import { REPO } from './dataset.ts'

export const CACHE = process.env['PR_REVIEW_EVAL_CACHE'] ?? join(tmpdir(), 'pr-review-eval')

type Edit = { editedAt: string; diff: string | null }
export type Body = {
  title: string
  body: string
  createdAt: string
  userContentEdits: { nodes: Edit[] }
}

/**
 * The text as it stood at a time. GitHub keeps the whole body of each edit in
 * `diff`. With no edits, the body never changed. Null when the text at that
 * time cannot be known.
 */
export function bodyAt(b: Body, before: string): string | null {
  const t = Date.parse(before)
  if (Date.parse(b.createdAt) > t) return null
  if (!b.userContentEdits.nodes.length) return b.body
  const then = b.userContentEdits.nodes
    .filter((e) => Date.parse(e.editedAt) <= t)
    .toSorted((x, y) => Date.parse(y.editedAt) - Date.parse(x.editedAt))[0]
  return then?.diff ?? null
}

/**
 * The issues of this repository that a PR's text names as the ones it is for:
 * `#N`, `owner/repo#N`, or the issue's full URL. GitHub's own list of linked
 * issues is today's, so it can hold one that was linked after the case's time.
 */
export function issuesNamed(body: string): number[] {
  const found = body.matchAll(
    /\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed)|part of):?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)(\d+)/gi,
  )
  const here = [...found].filter((m) => (m[1] ?? m[2] ?? REPO).toLowerCase() === REPO.toLowerCase())
  return [...new Set(here.map((m) => Number(m[3])))]
}

const EDITS = 'title body createdAt userContentEdits(first:100){nodes{editedAt diff}}'
async function bodyOf(number: number): Promise<Body> {
  const [owner, name] = REPO.split('/')
  const query = `query($n:Int!){repository(owner:"${owner}",name:"${name}"){i:issueOrPullRequest(number:$n){...on PullRequest{${EDITS}} ...on Issue{${EDITS}}}}}`
  const out = await runOk(['gh', 'api', 'graphql', '-F', `n=${number}`, '-f', `query=${query}`])
  return (JSON.parse(out) as { data: { repository: { i: Body } } }).data.repository.i
}

/** Fetches every case's commits into one bare clone. Run once, before prepare. */
export async function fetchCommits(cases: Case[], cache = CACHE): Promise<void> {
  const git = join(cache, 'repo.git')
  if (!existsSync(git)) await runOk(['git', 'init', '-q', '--bare', git])
  const missing: string[] = []
  for (const sha of new Set(cases.flatMap((c) => [c.sha, c.base])))
    await runOk(['git', '-C', git, 'cat-file', '-e', `${sha}^{tree}`]).catch(() =>
      missing.push(sha),
    )
  if (missing.length)
    await runOk(
      [
        'git',
        '-C',
        git,
        'fetch',
        '-q',
        '--no-tags',
        '--depth=1',
        `https://github.com/${REPO}.git`,
        ...missing,
      ],
      { timeoutMs: 15 * 60_000 },
    )
}

/** Change this when prepare writes a case differently, so that no older folder is reused. */
const FOLDERS = 'cases-2'

/** Writes the case's folder, or reuses it, and returns its path. */
export async function prepare(c: Case, cache = CACHE): Promise<string> {
  const dir = join(cache, FOLDERS, c.id)
  if (existsSync(dir)) return dir
  const git = join(cache, 'repo.git')
  mkdirSync(join(cache, FOLDERS), { recursive: true })
  const tmp = mkdtempSync(join(cache, FOLDERS, `.${c.id}-`))
  try {
    const diff = await runOk(['git', '-C', git, 'diff', c.base, c.sha])
    if (!diff) throw new Error(`case ${c.id}: nothing changed between its base and its commit`)
    writeFileSync(join(tmp, 'change.diff'), diff)
    writeFileSync(
      join(tmp, 'files.txt'),
      await runOk(['git', '-C', git, 'diff', '--numstat', c.base, c.sha]),
    )
    mkdirSync(join(tmp, 'head'))
    await runOk(['git', '-C', git, 'archive', '-o', join(tmp, 'head.tar'), c.sha])
    await runOk(['tar', '-xf', join(tmp, 'head.tar'), '-C', join(tmp, 'head')])
    rmSync(join(tmp, 'head.tar'))

    const pr = await bodyOf(c.pr)
    const body = bodyAt(pr, c.before)
    if (body === null) throw new Error(`case ${c.id}: GitHub has no description for that time`)
    writeFileSync(join(tmp, 'pr.md'), `# ${pr.title}\n\n${body}\n`)
    for (const n of issuesNamed(body)) {
      const issue = await bodyOf(n)
      const text = bodyAt(issue, c.before)
      if (text !== null) writeFileSync(join(tmp, `issue-${n}.md`), `# ${issue.title}\n\n${text}\n`)
    }
    // Another run may have prepared the same case meanwhile. Its copy is the same.
    if (existsSync(dir)) rmSync(tmp, { recursive: true, force: true })
    else renameSync(tmp, dir)
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true })
    throw e
  }
  return dir
}
