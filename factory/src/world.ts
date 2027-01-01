// One read of everything the rules decide from: every box (one `discobox
// ls`), each watched repository's GitHub state (one GraphQL query each), and
// the local files the owner's switches leave.
import { readFileSync, statfsSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import type { Config } from './config.ts'
import { botLogins, isBotLogin, owners } from './config.ts'
import type { Box, Discobox } from './discobox.ts'
import type { GitHub, OpenIssue, OpenPr, RepoState } from './github.ts'
import { lookupsFor } from './github.ts'
import type { SkillsView } from './skills.ts'
import type { WakeLog } from './state.ts'
import { stateDir } from './state.ts'

export type World = {
  config: Config
  now: Date
  boxes: Box[]
  repos: Map<string, RepoState>
  /** Repositories whose read failed: rules skip them, the run exits non-zero. */
  unread: Map<string, string>
  wakes: WakeLog
  /** Boxes a pause stopped (paused-boxes.json): started again only by /start. */
  parked: Set<string>
  /** The long-lived boxes' skills against worker-skills/: read only for the `skills` rule. */
  skills?: SkillsView
  /** This host's 1-minute load and free disk, when read (the liveness rule holds local starts on it). */
  host?: Host
}

export type Host = { load1: number; freeGiB: number }

/** This host's load and free disk now, as `factory launch` reads them. */
export function readHostRoom(): Host {
  const fs = statfsSync('/')
  return { load1: loadavg()[0] ?? 0, freeGiB: Math.floor((fs.bavail * fs.bsize) / 2 ** 30) }
}

/** The long-lived boxes (workers, long-lived.md), by job tag. */
export const LONG_LIVED_JOBS = ['merge-gate', 'merge-queue', 'pr-check'] as const
export const NORM_JOB = 'norm'
/** The owner's own boxes: touched only to tell the owner (start §3). */
export const OWNER_JOBS = ['adhoc', 'prototype'] as const
/** Jobs that are a worker's one job, counted against workers.max. */
export const WORKER_JOBS = [
  'deliver',
  'triage',
  'adr',
  'fix-ci',
  'rebase',
  'prototype',
  'community',
  'pr-review',
] as const

/**
 * Jobs counted against workers.max: every worker job, and the owner's own
 * boxes, which count like any worker (workers, Ad-hoc boxes).
 */
export const CAPACITY_JOBS: readonly string[] = [...WORKER_JOBS, 'adhoc']

export type Capacity = {
  /** Running or starting boxes this manager created with a CAPACITY_JOBS job. */
  workers: number
  /** Of those, triage boxes. */
  triage: number
  /** Running or starting WORKER_JOBS boxes on the local pool (workers.localMax). */
  local: number
}

/**
 * The counts the capacity keys limit (workers, Power: capacity counts
 * running workers), from one `discobox ls`. `self` is the manager's own box:
 * only boxes it created count, so an owner's hand-made box never takes a
 * slot. Unknown (off a box, in tests), every box counts.
 */
export function capacity(boxes: Box[], c: Config, self = ''): Capacity {
  const up = boxes.filter(
    (b) => (b.state === 'running' || b.state === 'starting') && (!self || b.createdBy === self),
  )
  const job = (b: Box) => b.tags.job ?? ''
  const workers = up.filter((b) => CAPACITY_JOBS.includes(job(b)))
  return {
    workers: workers.length,
    triage: workers.filter((b) => job(b) === 'triage').length,
    // The old filter, kept: pool.name, or the local pool when the CLI gives none.
    local: boxes.filter(
      (b) =>
        (b.state === 'running' || b.state === 'starting') &&
        (b.pool || c.workers.localPool) === c.workers.localPool &&
        (WORKER_JOBS as readonly string[]).includes(job(b)),
    ).length,
  }
}

const has = (list: readonly string[], v: string | undefined): boolean =>
  v !== undefined && list.includes(v)

export const isLongLived = (b: Box): boolean =>
  has(LONG_LIVED_JOBS, b.tags.job) || b.tags.job === NORM_JOB

/** Archived, or on its way there: an archiving box never works again (owner, 2026-12-02). */
// A box being purged after its archive shows `display: deleting` with a
// stopped state, and liveness kept waking it (2026-12-08): that counts too.
const GONE = ['archived', 'archiving', 'deleting', 'deleted']
export const isArchived = (b: Box): boolean => [b.state, b.display].some((s) => GONE.includes(s))

export const isLive = (b: Box): boolean => b.state !== '' && !isArchived(b)

export const isUp = (b: Box): boolean => b.state === 'running' || b.state === 'starting'

/** The box's waiting tag, if it has one. */
export const heldBy = (b: Box): string | undefined =>
  ['needs-input', 'blocked'].find((t) => t in b.tags)

/**
 * A box a line can be typed into after a start: asleep (stopped, suspended),
 * or up with its agent at rest. Never one whose agent shows a dialog
 * (`blocked`): typing would answer it (workers, Type into a worker).
 */
export function wakeable(b: Box): boolean {
  if (b.display === 'error') return false
  if (b.state === 'stopped' || b.state === 'suspended') return true
  return b.state === 'running' && ['idle', 'done', 'none'].includes(b.agent)
}

/** The live box that holds a PR: tagged repo and pr. */
export const boxForPr = (w: World, pr: OpenPr): Box | undefined =>
  w.boxes.find((b) => isLive(b) && b.tags.repo === pr.repo && b.tags.pr === String(pr.number))

/**
 * The PR's box to wake: of the live boxes tagged with it, one with no
 * `needs-input` or `blocked` tag first (a deliver box tagged ready beside a
 * blocked rebase box, 2026-12-08), else the first.
 */
/** Boxes that review a PR rather than work on it. */
const REVIEW_JOBS = ['pr-review', 'community']

const isRebase = (b: Box): boolean => ['rebase-pr', 'rebase'].includes(b.tags.job ?? '')

export function prWorker(w: World, pr: OpenPr): Box | undefined {
  // Only boxes that work on the PR: a pr-review or community-review box is
  // tagged with it too, and must never be woken to change it (2026-12-09).
  const all = w.boxes.filter(
    (b) =>
      isLive(b) &&
      b.tags.repo === pr.repo &&
      b.tags.pr === String(pr.number) &&
      !REVIEW_JOBS.includes(b.tags.job ?? ''),
  )
  // The PR's own worker before a rebase box, which only rebases and doesn't
  // answer a review (2026-12-09: score-low woke finished rebase boxes on
  // #2080 and #2136 while their deliver workers sat). A rebase box is picked
  // only when it's the PR's only box.
  all.sort((a, b) => Number(isRebase(a)) - Number(isRebase(b)))
  // Prefer a box that can be woken: not held, and not down on a closed
  // Default pool (2026-12-09: a stopped Default rebase box hid the PR's
  // deliver box on archil, so the rule asked for a relaunch instead).
  return all.find((b) => !heldBy(b) && !closedHere(w, b)) ?? all.find((b) => !heldBy(b)) ?? all[0]
}

/**
 * A live box that holds its issue: no other worker starts on it. A triage
 * box that has finished (tagged `ready`) is kept asleep until the issue
 * closes (owner, 2026-12-21), but it no longer holds the issue: its ADR or
 * delivery worker may start (#2670 was held by its own triage box).
 */
export const holdsIssue = (b: Box): boolean =>
  isLive(b) && !(b.tags.job === 'triage' && 'ready' in b.tags)

export const boxesForIssue = (w: World, repo: string, n: number): Box[] =>
  w.boxes.filter((b) => b.tags.repo === repo && b.tags.issue === String(n))

/**
 * The status/* labels in a label list. Rules read an item's status with
 * src/status.ts statusesOf, which follows manager.yaml github.project.
 */
export const statusOf = (labels: string[]): string[] =>
  labels.filter((l) => l.startsWith('status/'))

/** Whether a login is the bot's, now or formerly (manager.yaml github.formerBots). */
export const isBot = (w: World, login: string): boolean => isBotLogin(w.config, login)

/** An open issue or PR the world read, by repository and number. */
export function itemOf(w: World, repo: string, n: number): OpenIssue | OpenPr | undefined {
  const r = w.repos.get(repo)
  return r?.issues.find((i) => i.number === n) ?? r?.prs.find((p) => p.number === n)
}

export function issueOf(w: World, repo: string, n: number): OpenIssue | undefined {
  return w.repos.get(repo)?.issues.find((i) => i.number === n)
}

export function readParked(path = join(stateDir(), 'paused-boxes.json')): Set<string> {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return new Set()
  }
  // Either a list of ids or {id} objects, or {boxes: [...]} (the pause skill's form).
  const list = Array.isArray(data) ? data : ((data as { boxes?: unknown[] })?.boxes ?? [])
  return new Set(
    list
      .map((x) => (typeof x === 'string' ? x : (x as { id?: string })?.id))
      .filter((x): x is string => typeof x === 'string'),
  )
}

/** The issues a live triage box holds in a repository: their verdicts are read. */
export const triageHeld = (repo: string, boxes: Box[]): number[] =>
  boxes
    .filter((b) => isLive(b) && b.tags.job === 'triage' && b.tags.repo === repo)
    .map((b) => Number(b.tags.issue))
    .filter((n) => Number.isInteger(n) && n > 0)

export async function readWorld(opts: {
  config: Config
  gh: GitHub
  dbx: Discobox
  wakes: WakeLog
  now?: Date
  parked?: Set<string>
  /** Read GitHub at all (status and start-boxes don't need it). */
  github?: boolean
  /** Reads the long-lived boxes' skills (only when the `skills` rule runs). */
  skills?: (boxes: Box[]) => Promise<SkillsView>
  host?: Host
}): Promise<World> {
  const boxes = await opts.dbx.list()
  const skills = opts.skills ? await opts.skills(boxes) : undefined
  const repos = new Map<string, RepoState>()
  const unread = new Map<string, string>()
  if (opts.github !== false) {
    await Promise.all(
      opts.config.repos.map(async (r) => {
        try {
          repos.set(
            r.name,
            await opts.gh.readRepo(r.name, lookupsFor(r.name, boxes), {
              issues: triageHeld(r.name, boxes),
              authors: [...owners(opts.config), ...botLogins(opts.config)],
            }),
          )
        } catch (e) {
          unread.set(r.name, (e as Error).message)
        }
      }),
    )
  }
  return {
    config: opts.config,
    now: opts.now ?? new Date(),
    boxes,
    repos,
    unread,
    wakes: opts.wakes,
    parked: opts.parked ?? readParked(),
    skills,
    host: opts.host,
  }
}

/**
 * Whether the owner's switches let a worker box be started: never while
 * workers.stopped; while workers.paused, only for a pausedExcept issue (the
 * pause skill; `start` §3d starts the rest); never the owner's own boxes
 * (adhoc, prototype), which wait on the owner by design (workers, Power).
 * The gates guard in plan.ts refuses the same, as a backstop.
 */
/**
 * A box that is down on this host's pool while workers.localClosed is true,
 * and isn't long-lived: nothing may start it, and typing into a stopped box
 * starts it (owner, 2026-12-08).
 */
export function closedHere(w: World, b: Box): boolean {
  const { localClosed, localPool, localOnlyMax } = w.config.workers
  if (!localClosed || isLongLived(b) || isUp(b) || (b.pool || localPool) !== localPool) return false
  // A local-only job may start there while fewer than localOnlyMax run.
  return !(isLocalOnlyJob(b) && localUp(w.boxes, w.config) < localOnlyMax)
}

/**
 * A box whose job only runs on this host (validation, main-install, a
 * release): not a worker job, not the owner's, not long-lived. While
 * workers.localClosed, these may run on localPool, up to localOnlyMax
 * (owner, 2026-12-08: "open local but only put jobs dedicated to local like
 * the main-install. And then limit local to 2 running boxes, ignore the long
 * running boxes like merge queue").
 */
export const isLocalOnlyJob = (b: Box): boolean =>
  !isLongLived(b) && !has(CAPACITY_JOBS, b.tags.job) && (b.tags.job ?? '') !== ''

/**
 * Factory boxes up on localPool, the long-lived ones aside (the localOnlyMax
 * count). The owner's own boxes (adhoc, prototype, or untagged, started by
 * hand) and the manager's box aren't counted (owner, 2026-12-17: "Ad a rule
 * to skip my boxes, I'll move them later but they are idle").
 */
export const localUp = (boxes: Box[], c: Config): number =>
  boxes.filter(
    (b) =>
      isUp(b) &&
      !isLongLived(b) &&
      (b.tags.job ?? '') !== '' &&
      !has(OWNER_JOBS, b.tags.job) &&
      !('manager' in b.tags) &&
      (b.pool || c.workers.localPool) === c.workers.localPool,
  ).length

/** A launch for issue may be queued: not stopped, and not paused unless the issue is excepted. */
export function mayLaunch(w: World, issue: number): boolean {
  const { stopped, paused, pausedExcept } = w.config.workers
  return !stopped && (!paused || pausedExcept.includes(issue))
}

export function mayWake(w: World, b: Box): boolean {
  const { stopped, paused, pausedExcept } = w.config.workers
  if (stopped || (OWNER_JOBS as readonly string[]).includes(b.tags.job ?? '')) return false
  // `held`: off on purpose until the owner says (start §3c). No rule wakes
  // it (2026-12-31: stuck-drafts kept waking a worker the owner had held).
  if ('held' in b.tags) return false
  if (closedHere(w, b)) return false
  return !paused || pausedExcept.includes(Number(b.tags.issue))
}
