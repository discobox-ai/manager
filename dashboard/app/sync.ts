// Keeps the reports current without spending AI until someone looks:
// - app/watch.ts watches every repository in manager.yaml (conditional probes,
//   then GraphQL for what changed) and says which PRs to collect again;
// - collects and the waiting-issue search run here, three jobs at a time;
// - opening a report whose analysis is missing or stale starts the AI;
// - every change is numbered in a log that pages poll (/changes).
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { POLL_MS, PROJECT, REPO_QUALIFIERS } from './config.ts'
import {
  issueKey,
  issueNeedsAnalysis,
  isLive,
  listIssues,
  listReports,
  loadIssue,
  loadReport,
  needsAnalysis,
  prKey,
  REPOS,
  type Report,
  type WaitingIssue,
} from './data.ts'
import { projectStatuses } from './project.ts'
import { ghTransport, Watcher } from './watch.ts'

const run = promisify(execFile)
const root = new URL('..', import.meta.url).pathname

// Every change to a PR's or an issue's data, by key, for the change log.
export const bus: EventEmitter = new EventEmitter().setMaxListeners(200)
const changed = (repo: string, n: number) => {
  bus.emit('change', prKey(repo, n))
}

// --- queues ----------------------------------------------------------------

// Nothing reaches GitHub or the AI until the server starts watching
// (startWatch): importing the router, as the tests do, does no work.
let watching = false
const inflight = new Set<string>()
const waiting: (() => Promise<void>)[] = []
let running = 0
function enqueue(key: string, job: () => Promise<void>) {
  if (!watching || inflight.has(key)) return
  inflight.add(key)
  waiting.push(async () => {
    try {
      await job()
    } catch (e) {
      console.error(`[sync] ${key}:`, (e as Error).message.split('\n')[0])
    } finally {
      inflight.delete(key)
    }
  })
  pump()
}
function pump() {
  while (running < 3 && waiting.length) {
    const job = waiting.shift()!
    running++
    job().finally(() => {
      running--
      pump()
    })
  }
}

// At most one collect per PR every two minutes: a burst of events (a run of
// bot comments) becomes one collect now and one trailing collect after.
const lastCollect = new Map<string, number>()
const trailing = new Map<string, ReturnType<typeof setTimeout>>()
const GAP = 2 * 60_000
// A PR whose collect failed is left alone for 30 minutes: retrying at once
// spends the shared REST allowance on the same failure.
const failedAt = new Map<string, number>()
const FAIL_PAUSE = 30 * 60_000

export function collect(repo: string, n: number, why: string, now = false) {
  const key = `${repo}#${n}`
  if (!now && Date.now() - (failedAt.get(key) ?? 0) < FAIL_PAUSE) return
  const since = Date.now() - (lastCollect.get(key) ?? 0)
  if (!now && since < GAP) {
    if (!trailing.has(key))
      trailing.set(
        key,
        setTimeout(() => {
          trailing.delete(key)
          collect(repo, n, why + ', trailing')
        }, GAP - since),
      )
    return
  }
  lastCollect.set(key, Date.now())
  enqueue(`collect ${repo}#${n}`, async () => {
    const t0 = Date.now()
    try {
      await run(
        'node',
        [join(root, 'pipeline/collect.ts'), `https://github.com/${repo}/pull/${n}`],
        { maxBuffer: 64 << 20 },
      )
      failedAt.delete(key)
    } catch (e) {
      failedAt.set(key, Date.now())
      throw e
    }
    console.log(`[sync] collected ${repo}#${n} (${why}) in ${Date.now() - t0}ms`)
    changed(repo, n)
  })
}

// An analysis that failed is not tried again for 30 minutes for the same
// input (the PR's head, the issue's last update): every live update of an
// open page asks again, and each try is a model run. New input tries at once.
// The page shows the failure in place of its spinner until then.
const analysisFailed = new Map<string, { input: string; at: number; error: string }>()
const failedRecently = (key: string, input: string) => {
  const f = analysisFailed.get(key)
  return !!f && f.input === input && Date.now() - f.at < FAIL_PAUSE
}
const failure = (key: string, input: string) =>
  failedRecently(key, input) ? analysisFailed.get(key)!.error : undefined
// The script's own `Error:` line from its stderr, else the exec error's first line.
export function failureReason(e: unknown) {
  const err = e as Error & { stderr?: string }
  const line = String(err.stderr ?? '')
    .split('\n')
    .reverse()
    .find((l) => /^\w*Error: /.test(l))
  return (line ?? err.message.split('\n')[0]).replace(/^\w*Error: /, '').slice(0, 300)
}
async function runAnalysis(key: string, input: string, script: string, args: string[]) {
  try {
    const { stdout } = await run('node', [join(root, script), ...args], { maxBuffer: 64 << 20 })
    analysisFailed.delete(key)
    console.log(`[sync] ${stdout.trim()}`)
  } catch (e) {
    analysisFailed.set(key, { input, at: Date.now(), error: failureReason(e) })
    throw e
  }
}

export function analyse(r: Report) {
  const key = `analyse ${r.repo}#${r.number}`
  if (!needsAnalysis(r) || failedRecently(key, r.headSha)) return
  enqueue(key, async () => {
    // Failed or not, an open page reloads: a failure replaces its spinner.
    try {
      await runAnalysis(key, r.headSha, 'pipeline/analyze.ts', [r.repo, String(r.number)])
    } finally {
      changed(r.repo, r.number)
    }
  })
}

export const isBusy = (r: Report) => inflight.has(`analyse ${r.repo}#${r.number}`)
export const analysisError = (r: Report) =>
  isBusy(r) ? undefined : failure(`analyse ${r.repo}#${r.number}`, r.headSha)

// --- issues waiting on the owner ------------------------------------------------
// One GraphQL search: on start, on any issue event (at most once a minute),
// and on page views (at most every 5 minutes).
let lastIssues = 0
export function refreshIssues(soon = false, now = false) {
  if (!now && Date.now() - lastIssues < (soon ? 60_000 : 5 * 60_000)) return
  lastIssues = Date.now()
  enqueue('issues', async () => {
    const before = new Map(listIssues().map((i) => [issueKey(i.repo, i.number), i.updatedAt]))
    const { stdout } = await run('node', [join(root, 'pipeline/issues.ts')], {
      maxBuffer: 64 << 20,
    })
    console.log(`[sync] ${stdout.trim()}`)
    const after = listIssues()
    for (const i of after)
      if (before.get(issueKey(i.repo, i.number)) !== i.updatedAt)
        bus.emit('change', issueKey(i.repo, i.number))
    bus.emit('change', 'issues') // the lists may have gained or lost one
  })
}

export function analyseIssue(i: WaitingIssue) {
  const key = `analyse issue ${i.repo}#${i.number}`
  if (!issueNeedsAnalysis(i) || failedRecently(key, i.updatedAt)) return
  enqueue(key, async () => {
    try {
      await runAnalysis(key, i.updatedAt, 'pipeline/analyze-issue.ts', [i.repo, String(i.number)])
    } finally {
      bus.emit('change', issueKey(i.repo, i.number))
      bus.emit('change', 'issues') // the decision round lists every issue's card
    }
  })
}
export const isIssueBusy = (i: WaitingIssue) => inflight.has(`analyse issue ${i.repo}#${i.number}`)
export const issueAnalysisError = (i: WaitingIssue) =>
  isIssueBusy(i) ? undefined : failure(`analyse issue ${i.repo}#${i.number}`, i.updatedAt)

// --- the Factory project's Status ----------------------------------------------
// While the project is the source of status (app/project.ts), its open items
// are read every two minutes: a card moved in the project changes no
// repository, so the probes never see it. A PR whose (or whose issue's)
// Status changed is reloaded on the pages; an issue's change re-reads the
// waiting issues.
let lastProject = 0
export function refreshProject(now = false) {
  if (!PROJECT || (!now && Date.now() - lastProject < GAP)) return
  lastProject = Date.now()
  enqueue('project', async () => {
    const before = projectStatuses() ?? {}
    const { stdout } = await run('node', [join(root, 'pipeline/project.ts')], {
      maxBuffer: 64 << 20,
    })
    console.log(`[sync] ${stdout.trim()}`)
    const after = projectStatuses() ?? {}
    const moved = new Set(
      [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
        (k) => before[k]?.status !== after[k]?.status,
      ),
    )
    if (moved.size === 0) return
    for (const r of listReports().filter(isLive))
      if (
        moved.has(`${r.repo}#${r.number}`) ||
        (r.issue && moved.has(`${r.repo}#${r.issue.number}`))
      )
        changed(r.repo, r.number)
    if ([...moved].some((k) => (after[k] ?? before[k])?.kind === 'Issue')) refreshIssues(true)
  })
}

// --- watching GitHub -----------------------------------------------------------
// app/watch.ts: conditional probes per repository, GraphQL only when one
// changed. It hands back what to collect.
const watcher = new Watcher(
  REPOS,
  {
    known: (repo, n) => {
      const r = loadReport(repo, n)
      return r ? { headSha: r.headSha, updatedAt: r.updatedAt, open: isLive(r) } : null
    },
    knownOpen: (repo) =>
      listReports()
        .filter((r) => r.repo === repo && isLive(r))
        .map((r) => r.number),
    linking: (repo, issue) =>
      listReports()
        .filter((r) => r.repo === repo && r.issue?.number === issue)
        .map((r) => r.number),
    collect: (repo, n, why) => collect(repo, n, why),
    issuesChanged: () => refreshIssues(true),
  },
  ghTransport,
)

export function startWatch() {
  if (watching) return
  watching = true
  refreshIssues(false, true)
  let passing = false
  const tick = async () => {
    if (passing) return // a slow pass is never doubled up
    passing = true
    try {
      refreshProject()
      await watcher.pass()
    } finally {
      passing = false
    }
  }
  void tick()
  setInterval(tick, POLL_MS)
}

// Recent changes, numbered, for pages to poll.
type Change = { seq: number; key: string }
const log: { seq: number; changes: Change[] } = { seq: 0, changes: [] }
bus.on('change', (key: string) => {
  log.changes.push({ seq: ++log.seq, key })
  if (log.changes.length > 1000) log.changes.splice(0, log.changes.length - 1000)
})
// The keys changed after `since`, or reset when `since` is older than what we keep.
export function changesSince(since: number): { seq: number; keys: string[]; reset?: boolean } {
  const first = log.changes[0]?.seq ?? log.seq + 1
  if (since > log.seq || (since < first - 1 && log.changes.length))
    return { seq: log.seq, keys: [], reset: since !== 0 }
  return {
    seq: log.seq,
    keys: [...new Set(log.changes.filter((c) => c.seq > since).map((c) => c.key))],
  }
}

// --- assigned to a person -------------------------------------------------------
// One GraphQL search per login, cached for 5 minutes: the open PRs and issues
// assigned to them. A PR also counts when the issue it closes is assigned.
const mineCache: Map<string, { at: number; keys: string[] }> = new Map()
export async function assignedTo(login: string): Promise<string[]> {
  const hit = mineCache.get(login)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.keys
  const query = `query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { __typename ... on Issue { number repository { nameWithOwner } } ... on PullRequest { number repository { nameWithOwner } } } } }`
  const items: { kind: string; repo: string; n: number }[] = []
  let after: string | null = null
  for (let page = 0; page < 5; page++) {
    const args = [
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-f',
      `q=${REPO_QUALIFIERS} is:open assignee:${login}`,
    ]
    if (after) args.push('-f', `after=${after}`)
    const { stdout } = await run('gh', args, { maxBuffer: 16 << 20 })
    const sr = JSON.parse(stdout).data.search
    for (const n of sr.nodes)
      if (n?.number)
        items.push({ kind: n.__typename, repo: n.repository.nameWithOwner, n: n.number })
    if (!sr.pageInfo.hasNextPage) break
    after = sr.pageInfo.endCursor
  }
  const keys = new Set<string>()
  const issues = new Set<string>()
  for (const it of items) {
    if (it.kind === 'PullRequest') keys.add(prKey(it.repo, it.n))
    else {
      keys.add(issueKey(it.repo, it.n))
      issues.add(`${it.repo}#${it.n}`)
    }
  }
  for (const r of listReports())
    if (r.issue && issues.has(`${r.repo}#${r.issue.number}`)) keys.add(prKey(r.repo, r.number))
  const out = [...keys]
  mineCache.set(login, { at: Date.now(), keys: out })
  return out
}

// --- what a number is ---------------------------------------------------------
// A number in a repository is either a PR or an issue (as on GitHub). What we
// hold answers at once; otherwise one REST call, remembered.
const kinds: Map<string, 'pr' | 'issue'> = new Map()
export async function kindOf(repo: string, n: number): Promise<'pr' | 'issue' | null> {
  if (loadReport(repo, n)) return 'pr'
  if (loadIssue(repo, n)) return 'issue'
  const key = `${repo}#${n}`
  if (kinds.has(key)) return kinds.get(key)!
  try {
    const { stdout } = await run('gh', [
      'api',
      `repos/${repo}/issues/${n}`,
      '--jq',
      'if .pull_request then "pr" else "issue" end',
    ])
    const k = stdout.trim() === 'pr' ? 'pr' : 'issue'
    kinds.set(key, k)
    return k
  } catch {
    return null // no such number (or no access)
  }
}
