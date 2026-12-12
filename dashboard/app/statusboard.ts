// The pipeline page's data (owner, 2026-12-12: "a new page that breaks down
// all issues and prs by status blocked/in-progress/unknown/etc and show
// various appropriate graphs and status so we can get an overview of the
// pipeline"). pipeline/statusboard.ts collects every open issue and PR from
// GitHub into <data>/statusboard.json; this file buckets them, by the
// factory's status labels (manager docs/labels.md) and, for a PR, by the
// stage it's at. Pure but for loading and the refresh below.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DATA_DIR } from './config.ts'

export type BoardComment = { author: string; at: string; body: string }
export type BoardIssue = {
  repo: string
  number: number
  title: string
  url: string
  author: string
  createdAt: string
  updatedAt: string
  assignees: string[]
  labels: string[]
  /** Label events, oldest first: when each label last went on. */
  labelled: { label: string; at: string }[]
  /** The newest few comments, oldest first, each cut to its first 600 characters. */
  comments: BoardComment[]
}
export type BoardPr = {
  repo: string
  number: number
  title: string
  url: string
  author: string
  createdAt: string
  updatedAt: string
  draft: boolean
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  head: string
  body: string
  assignees: string[]
  labels: string[]
  closes: number[]
  /** The CI rollup at its head commit; null when it has no checks. */
  ci: 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null
  approvals: { by: string; at: string }[]
  /** The bot's Process check and Merge score comments, oldest first. */
  comments: BoardComment[]
}
export type BoardData = {
  collectedAt: string
  repos: string[]
  /** The owner and co-owners: whose approval counts, besides an issue's assignees. */
  owners: string[]
  bot: string
  issues: BoardIssue[]
  prs: BoardPr[]
}

// --- an issue's status -------------------------------------------------------------

/** The status an item shows, most telling first when it carries several. */
export const STATUSES = [
  'needs-decision',
  'needs-input',
  'blocked',
  'waiting-external',
  'paused',
  'in-review',
  'in-progress',
  'ready',
  'triaged',
] as const
export type Status = (typeof STATUSES)[number] | 'tracking' | 'unknown'

export const STATUS_TITLE: Record<Status, string> = {
  'needs-decision': 'Needs your decision',
  'needs-input': 'Needs your input',
  blocked: 'Blocked',
  'waiting-external': 'Waiting on someone outside',
  paused: 'Paused',
  'in-review': 'In review',
  'in-progress': 'In progress',
  ready: 'Ready',
  triaged: 'Triaged, waiting for a sponsor',
  tracking: 'Tracking',
  unknown: 'No status',
}

export function statusOf(labels: string[]): Status {
  for (const s of STATUSES) if (labels.includes(`status/${s}`)) return s
  if (labels.includes('tracking')) return 'tracking'
  return 'unknown'
}

/**
 * The chart's groups: eight, one categorical colour each in fixed order,
 * "no status" the neutral. Each status falls in one.
 */
export const GROUPS = [
  { key: 'owner', title: 'Waiting on you', statuses: ['needs-decision', 'needs-input'] },
  { key: 'blocked', title: 'Blocked', statuses: ['blocked', 'waiting-external'] },
  { key: 'sponsor', title: 'Waiting for a sponsor', statuses: ['triaged'] },
  { key: 'ready', title: 'Ready', statuses: ['ready'] },
  { key: 'progress', title: 'In progress', statuses: ['in-progress'] },
  { key: 'review', title: 'In review', statuses: ['in-review'] },
  { key: 'parked', title: 'Parked or tracking', statuses: ['paused', 'tracking'] },
  { key: 'unknown', title: 'No status', statuses: ['unknown'] },
] as const satisfies readonly { key: string; title: string; statuses: readonly Status[] }[]
export type GroupKey = (typeof GROUPS)[number]['key']

export const groupOf = (s: Status): GroupKey =>
  GROUPS.find((g) => (g.statuses as readonly Status[]).includes(s))!.key

/** When an issue's current status went on: its newest label event for it, else its last update. */
export function statusSince(
  i: Pick<BoardIssue, 'labelled' | 'labels' | 'updatedAt' | 'createdAt'>,
): string {
  const s = statusOf(i.labels)
  if (s === 'unknown') return i.createdAt
  const label = s === 'tracking' ? 'tracking' : `status/${s}`
  const on = i.labelled.filter((e) => e.label === label).at(-1)
  return on?.at ?? i.updatedAt
}

const BLOCKING = /\bblock(ed|s|ing)?\b|\bwaits?\s+(on|for)\b|\buntil\b/i

/** What the newest blocking comment names: #N (this repository) or owner/repo#N. */
export function blockersOf(i: Pick<BoardIssue, 'repo' | 'number' | 'comments'>): string[] {
  const c = i.comments.filter((x) => BLOCKING.test(x.body)).at(-1)
  if (!c) return []
  const out = new Set<string>()
  for (const m of c.body.matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/g)) {
    const repo = m[1] ?? i.repo
    if (repo === i.repo && Number(m[2]) === i.number) continue
    out.add(repo === i.repo ? `#${m[2]}` : `${repo.split('/')[1]}#${m[2]}`)
  }
  return [...out]
}

// --- a PR's stage --------------------------------------------------------------------

export const STAGES = [
  'draft',
  'conflicting',
  'ci-failing',
  'ci-running',
  'process-missing',
  'score-low',
  'checking',
  'in-review',
  'approved',
  'outside',
] as const
export type Stage = (typeof STAGES)[number]

export const STAGE_TITLE: Record<Stage, string> = {
  draft: 'Draft',
  conflicting: 'Conflicts with its base',
  'ci-failing': 'CI failing',
  'ci-running': 'CI running',
  'process-missing': 'Process check missing',
  'score-low': 'Merge score under 90',
  checking: 'Green, waiting for its checks',
  'in-review': 'In review, ready for approval',
  approved: 'Approved, merging',
  outside: 'Not the bot’s (community or teammate)',
}

const short = (sha: string) => sha.slice(0, 7)

/** The newest Merge score the bot posted for this head, or null. */
export function scoreAtHead(pr: Pick<BoardPr, 'comments' | 'head'>, bot: string): number | null {
  const c = pr.comments
    .filter(
      (x) =>
        x.author === bot && x.body.startsWith('**Merge score**') && x.body.includes(short(pr.head)),
    )
    .at(-1)
  const m = c && /\*\*(\d+)\/100/.exec(c.body)
  return m ? Number(m[1]) : null
}

/** The bot's newest Process check for this head: passed, missing, or none yet. */
export function processAtHead(
  pr: Pick<BoardPr, 'comments' | 'head'>,
  bot: string,
): 'passed' | 'missing' | null {
  const c = pr.comments
    .filter(
      (x) =>
        x.author === bot && x.body.startsWith('**Process check') && x.body.includes(short(pr.head)),
    )
    .at(-1)
  if (!c) return null
  return c.body.startsWith('**Process check: missing**') ? 'missing' : 'passed'
}

/** The issue numbers a PR is for: the ones it closes and a `Part of #N`. */
export function prIssueNumbers(pr: Pick<BoardPr, 'closes' | 'body'>): number[] {
  const out = new Set(pr.closes)
  for (const m of pr.body.matchAll(/Part of #(\d+)\b/gi)) out.add(Number(m[1]))
  return [...out]
}

export function stageOf(pr: BoardPr, d: Pick<BoardData, 'owners' | 'bot' | 'issues'>): Stage {
  if (pr.author !== d.bot) return 'outside'
  if (pr.draft) return 'draft'
  if (pr.mergeable === 'CONFLICTING') return 'conflicting'
  if (pr.ci === 'FAILURE' || pr.ci === 'ERROR') return 'ci-failing'
  if (pr.ci === 'PENDING' || pr.ci === 'EXPECTED') return 'ci-running'
  const nums = new Set(prIssueNumbers(pr))
  const sponsors = d.issues
    .filter((i) => i.repo === pr.repo && nums.has(i.number))
    .flatMap((i) => i.assignees)
  const who = new Set([...d.owners, ...sponsors])
  if (pr.approvals.some((a) => who.has(a.by) && a.at === pr.head)) return 'approved'
  if (pr.labels.includes('status/in-review')) return 'in-review'
  if (processAtHead(pr, d.bot) === 'missing') return 'process-missing'
  const score = scoreAtHead(pr, d.bot)
  if (score !== null && score < 90) return 'score-low'
  return 'checking'
}

// --- the page's numbers --------------------------------------------------------------

export type Item = {
  kind: 'issue' | 'pr'
  repo: string
  number: number
  title: string
  url: string
  /** The dashboard's own page for it, when it has one. */
  href: string
  assignees: string[]
  status: Status
  group: GroupKey
  /** Hours in its current status (an issue) or since its last update (a PR). */
  ageH: number
  stage?: Stage
  blockers?: string[]
}

export const AGES = [
  { key: 'd1', title: 'under a day', maxH: 24 },
  { key: 'd3', title: '1 to 3 days', maxH: 72 },
  { key: 'w1', title: '3 to 7 days', maxH: 168 },
  { key: 'w4', title: '1 to 4 weeks', maxH: 672 },
  { key: 'old', title: 'over 4 weeks', maxH: Infinity },
] as const
export type AgeKey = (typeof AGES)[number]['key']
export const ageOf = (h: number): AgeKey => AGES.find((a) => h < a.maxH)!.key

export type Board = {
  collectedAt: string
  repos: string[]
  issues: Item[]
  prs: Item[]
  tiles: {
    owner: number
    ready: number
    blocked: number
    progress: number
    sponsor: number
    unknown: number
  }
  /** Open issues per repository, by group. */
  byRepo: { repo: string; counts: Record<GroupKey, number>; total: number }[]
  /** Open PRs by stage. */
  stages: { stage: Stage; count: number }[]
  /** Open issues per group, by how long they've sat in their status. */
  ages: { group: GroupKey; counts: Record<AgeKey, number>; total: number }[]
}

const zero = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>

const shortRepo = (repo: string) => repo.split('/')[1] ?? repo

export function computeBoard(d: BoardData, now = Date.now()): Board {
  const hours = (iso: string) => Math.max(0, (now - Date.parse(iso)) / 3_600_000)
  const issues: Item[] = d.issues.map((i) => {
    const status = statusOf(i.labels)
    return {
      kind: 'issue',
      repo: i.repo,
      number: i.number,
      title: i.title,
      url: i.url,
      href: `/issue/${shortRepo(i.repo)}/${i.number}`,
      assignees: i.assignees,
      status,
      group: groupOf(status),
      ageH: hours(statusSince(i)),
      ...(status === 'blocked' || status === 'waiting-external' ? { blockers: blockersOf(i) } : {}),
    }
  })
  const prs: Item[] = d.prs.map((p) => {
    const stage = stageOf(p, d)
    // A PR shows its issue's waiting status (the heartbeat's pr-status rule
    // copies it on); otherwise it's in progress, or in review once its stage is.
    const labelled = statusOf(p.labels)
    const status: Status =
      labelled !== 'unknown'
        ? labelled
        : stage === 'in-review' || stage === 'approved'
          ? 'in-review'
          : 'in-progress'
    return {
      kind: 'pr',
      repo: p.repo,
      number: p.number,
      title: p.title,
      url: p.url,
      href: `/pr/${shortRepo(p.repo)}/${p.number}`,
      assignees: p.assignees,
      status,
      group: groupOf(status),
      ageH: hours(p.updatedAt),
      stage,
    }
  })
  const count = (xs: Item[], f: (x: Item) => boolean) => xs.filter(f).length
  const groupKeys = GROUPS.map((g) => g.key)
  const ageKeys = AGES.map((a) => a.key)
  const byRepo = d.repos
    .map((repo) => {
      const counts = zero(groupKeys)
      for (const i of issues) if (i.repo === repo) counts[i.group]++
      return { repo, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }
    })
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
  const ages = GROUPS.map((g) => {
    const counts = zero(ageKeys)
    for (const i of issues) if (i.group === g.key) counts[ageOf(i.ageH)]++
    return { group: g.key, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }
  })
  return {
    collectedAt: d.collectedAt,
    repos: d.repos,
    issues,
    prs,
    tiles: {
      owner: count(issues, (i) => i.group === 'owner') + count(prs, (p) => p.stage === 'in-review'),
      ready: count(prs, (p) => p.stage === 'in-review'),
      blocked: count(issues, (i) => i.group === 'blocked'),
      progress: count(issues, (i) => i.status === 'in-progress'),
      sponsor: count(issues, (i) => i.status === 'triaged'),
      unknown: count(issues, (i) => i.status === 'unknown'),
    },
    byRepo,
    stages: STAGES.map((stage) => ({ stage, count: count(prs, (p) => p.stage === stage) })),
    ages,
  }
}

// --- loading and refreshing ----------------------------------------------------------

const FILE = () => join(DATA_DIR, 'statusboard.json')

export function loadBoard(): BoardData | null {
  if (!existsSync(FILE())) return null
  try {
    return JSON.parse(readFileSync(FILE(), 'utf8')) as BoardData
  } catch {
    return null
  }
}

// pipeline/statusboard.ts on a page view, at most every 10 minutes (it
// spends the bot's GraphQL allowance); a failed run waits 30 minutes.
const GAP_MS = 10 * 60_000
const FAIL_MS = 30 * 60_000
let last = 0
let running = false
let failed: { at: number; error: string } | null = null
const script = fileURLToPath(new URL('../pipeline/statusboard.ts', import.meta.url))

export function refreshBoard(): void {
  const t = Date.now()
  if (running || t - last < GAP_MS || (failed && t - failed.at < FAIL_MS)) return
  last = t
  running = true
  execFile(
    process.execPath,
    [script],
    { maxBuffer: 64 << 20, timeout: 10 * 60_000 },
    (err, stdout, stderr) => {
      running = false
      if (err) {
        failed = {
          at: Date.now(),
          error: (stderr || err.message).trim().split('\n').at(-1) ?? 'failed',
        }
        console.error(`[statusboard] ${failed.error}`)
        return
      }
      failed = null
      console.log(`[sync] ${stdout.trim()}`)
    },
  )
}

export const boardRefreshing = (): boolean => running
export const boardError = (): string | undefined => (running ? undefined : failed?.error)
