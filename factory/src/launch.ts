// factory launch: one worker box for one job, the way the `workers` skill's
// Launch section says. The plan is pure: given the facts (manager.yaml, one
// `discobox ls`, the host's load and disk, the checkout, the issue), it
// computes the pool, harness, role, command and tags, and every refusal
// docs/gates.md or manager.yaml calls for. commands/launch.ts gathers the
// facts and, with --apply, runs it.
//
// Ported from scripts/launch; the comments that record incidents came with it.
import { statusMode, statusView } from './status.ts'
import type { Config } from './config.ts'
import type { Box } from './discobox.ts'
import type { Gate } from './gates.ts'
import { GATES } from './gates.ts'
import type { IssueDetail } from './github.ts'
import {
  capacity,
  CAPACITY_JOBS,
  LONG_LIVED_JOBS,
  NORM_JOB,
  holdsIssue,
  isLive,
  localUp,
} from './world.ts'

/** The security mirrors' credential (roles/README.md, Security mirrors). */
export const SECURITY_SECRET = 'github-security'
/** What every mirror box's prompt ends with (worker-skills/security). */
export const SECURITY_LINE = 'Load the security skill too.'

export type LaunchArgs = {
  skill: string
  repo: string
  issue?: number
  /** --pr N: the PR the box works on, tagged `pr` at launch (a pr-review box has no issue). */
  pr?: number
  job?: string
  prompt?: string
  role?: string
  base?: string
  harness?: string
  /** -i OWNER/REPO[@REF]: an extra public source, as `discobox run -i`. */
  includes: string[]
  /** --bind SECRET:VAR@HOSTS or SECRET:VAR,policy=roles/<file>.json (manager.yaml providers). */
  binds: string[]
  noSource: boolean
  noLabel: boolean
  pool?: string
  local: boolean
  ignoreLoad: boolean
  ignorePause: boolean
  /**
   * --owner-local: the owner allowed this one job on the local pool while it
   * is closed (owner, 2026-12-10, discobox#2359: "run that one on the default
   * pool"). Counted against workers.localOnlyMax like a local-only job.
   */
  ownerLocal?: boolean
}

export const launchArgs = (a: Pick<LaunchArgs, 'skill' | 'repo'> & Partial<LaunchArgs>) =>
  ({
    includes: [],
    binds: [],
    noSource: false,
    noLabel: false,
    local: false,
    ignoreLoad: false,
    ignorePause: false,
    ...a,
  }) satisfies LaunchArgs

/** Everything a launch decides from, read once. */
export type LaunchFacts = {
  config: Config
  boxes: Box[]
  /** The manager's own box id ('' off a box): capacity counts only boxes it created. */
  self: string
  host: { load1: number; freeGiB: number }
  nowSec: number
  /** When the last local launch was (epoch seconds), if one is recorded. */
  lastLocalLaunch?: number
  checkout: { clean: boolean; atOriginMain: boolean }
  /** The role a worker skill's frontmatter names; undefined when there is no such skill. */
  skillRole: (skill: string) => string | undefined
  roleExists: (role: string) => boolean
  /** The issue, when --issue is given. */
  issue?: IssueDetail
  /** Feature tracks' epic bodies, by epic number, for this repository. */
  epics: Map<number, string>
  /** The one delegated GitHub secret's name; '' when there is none or more than one. */
  ghSecret: string
  /** This checkout's worker-skills directory, absolute. */
  skillsDir: string
  /** Pools held after failing to deliver a box its source ('*' is every pool). */
  heldPools?: string[]
}

/**
 * The overflow pool a new box goes to: of workers.overflowPools not held, the
 * one with the fewest live boxes of ours, so they fill evenly (owner,
 * 2026-12-10: "evenly create the same number across boxd and archil"); ties
 * go to the earlier in the list. '' when none is free.
 */
export function pickOverflow(f: LaunchFacts): string {
  const w = f.config.workers
  const pools = w.overflowPools?.length ? w.overflowPools : w.overflowPool ? [w.overflowPool] : []
  const held = f.heldPools ?? []
  if (held.includes('*')) return ''
  const live = f.boxes.filter(
    (b) => (b.state === 'running' || b.state === 'starting') && (!f.self || b.createdBy === f.self),
  )
  const free = pools.filter((p) => !held.includes(p))
  let best = ''
  let fewest = Infinity
  for (const p of free) {
    const n = live.filter((b) => b.pool === p).length
    if (n < fewest) {
      best = p
      fewest = n
    }
  }
  return best
}

/** A launch that can't be built as asked: a bad flag or a missing file. */
export class LaunchUsageError extends Error {}

export type RefusalReason =
  | 'stopped'
  | 'closed'
  | 'paused'
  | 'dirty'
  | 'unpushed'
  | 'max'
  | 'triageMax'
  | 'busy'
  | 'gap'
  | 'held'
  | 'credential'

/**
 * A launch the gates refuse. `cites` names the docs/gates.md row or the
 * manager.yaml key it follows.
 */
export class LaunchRefusal extends Error {
  readonly reason: RefusalReason
  readonly cites: Gate | string
  constructor(reason: RefusalReason, cites: Gate | string, message: string) {
    super(message)
    this.reason = reason
    this.cites = cites
  }
}

export type LaunchPlan = {
  args: LaunchArgs
  job: string
  role: string
  harness: string
  bugFix: boolean
  /** '' for the default (local) pool. */
  pool: string
  /** Why it isn't the default pool, or why the default pool refuses. */
  poolWhy: string
  base: string
  track?: number
  /** The fork owner, for a role that pushes; '' for one that doesn't. */
  fork: string
  prompt: string
  /** The arguments after `discobox run`. */
  runArgs: string[]
  tags: Record<string, string>
  description: string
  /** A deliver or ADR issue moves to status/in-progress, and these come off. */
  relabel?: {
    remove: string[]
    /** Where its status goes, when not the labels alone (src/status.ts): both, or the project only. */
    project?: 'dual' | 'project'
    /** Its item in the Factory project, and its node id, when read. */
    itemId?: string
    contentId?: string
  }
}

const JOBS: Record<string, string> = {
  'deliver-issue': 'deliver',
  'triage-issue': 'triage',
  'propose-adr': 'adr',
  'fix-ci': 'fix-ci',
  'rebase-pr': 'rebase',
  'validate-release': 'validate',
  'migrate-labels': 'labels',
  'cut-release': 'tag',
  'merge-track': 'merge',
  'community-review': 'community',
  'pr-review': 'pr-review',
  'transfer-fix': 'transfer-fix',
}

/**
 * The skills whose boxes may go to the overflow pool (owner, 2026-11-23:
 * "ensure that all long running boxes, like norm, prcoess checks, live runs,
 * run on local also. Only want "worker" boxes to go to archil").
 */
export const OVERFLOW_SKILLS: readonly string[] = [
  'deliver-issue',
  'triage-issue',
  'propose-adr',
  'fix-ci',
  'rebase-pr',
  'prototype',
  'community-review',
  'pr-review',
  'transfer-fix',
]

/** Roles that don't push take no fork. */
const NO_PUSH = ['github-triage', 'github-labels', 'github-manager', 'none']

/** Jobs that may hold one issue more than once: the two validation boxes of one run. */
const SHARED_ISSUE_JOBS = ['validate']

/**
 * Jobs that work on an issue's open PR beside its own worker: a rebase or a
 * CI fix is a fresh, short box, so it doesn't wait for the issue's old box
 * (owner, 2026-12-05: rebase conflicting PRs with new workers, not by waking
 * their old boxes). Only one of the same job holds an issue at a time.
 */
const PR_JOBS = ['rebase', 'fix-ci']

/** The proxy judge clips a prompt at 256 bytes and reads the cut as hidden instructions. */
export const MAX_PROMPT_BYTES = 256

export function defaultPrompt(skill: string, repo: string, issue: number): string | undefined {
  switch (skill) {
    case 'deliver-issue':
      return `Deliver issue #${issue} in ${repo}.`
    case 'triage-issue':
      return `Triage issue #${issue} in ${repo}.`
    case 'propose-adr':
      return `Propose an ADR for issue #${issue} in ${repo}.`
    case 'transfer-fix':
      return `Transfer the approved fix for issue #${issue} in ${repo}.`
    default:
      return undefined
  }
}

const mentions = (body: string, issue: number): boolean =>
  new RegExp(`#${issue}([^0-9]|$)`, 'm').test(body)

type PoolChoice = { pool: string; why: string; refusal?: LaunchRefusal }

/**
 * Where the box runs (owner, 2026-11-23: "if the local load average is
 * higher than 100 ... we launch new boxes on archil. We prefer local default
 * pool as long as there is enough disk space and load is low enough").
 * Before that, a busy host launched nothing (owner, 2026-11-20).
 * --ignore-load is for a box the owner asked for by name on this host;
 * --pool picks the pool outright.
 */
export function choosePool(a: LaunchArgs, f: LaunchFacts): PoolChoice {
  const w = f.config.workers
  const overflow = pickOverflow(f)
  // Long-lived and live-run boxes never overflow: only worker jobs do.
  let local = a.local || !OVERFLOW_SKILLS.includes(a.skill)
  const live = !!f.issue && f.issue.body.includes('**live**')
  if (!local && live) local = true
  let pool = a.pool ?? ''
  let why = ''
  const busy = (msg: string): PoolChoice => ({
    pool: '',
    why,
    refusal: new LaunchRefusal('busy', GATES.load, msg),
  })
  // Nothing launches on this host's pool (owner, 2026-12-08: "do not start
  // any box on the default pool and launch no new box on the default pool").
  // A worker job goes to the overflow pool; anything else isn't launched,
  // except the long-lived boxes (owner, 2026-12-08: "can we launch any
  // machine on the default pool that is a long running task, like
  // merge-gate").
  const longLived = (LONG_LIVED_JOBS as readonly string[]).includes(a.skill) || a.skill === NORM_JOB
  // Local-only jobs (main-install, validation, a release, a live run) may
  // run here, at most workers.localOnlyMax at once besides the long-lived
  // boxes (owner, 2026-12-08: "open local but only put jobs dedicated to
  // local like the main-install. And then limit local to 2 running boxes").
  if (w.localClosed && !longLived && (!pool || pool === w.localPool)) {
    const closed = (msg: string): PoolChoice => ({
      pool: '',
      why: 'workers.localClosed is true',
      refusal: new LaunchRefusal('closed', 'manager.yaml workers.localClosed', msg),
    })
    const workerJob = OVERFLOW_SKILLS.includes(a.skill) && !live && !a.ownerLocal
    if (workerJob) {
      if (pool) return closed(`workers.localClosed is true: no worker job launches on ${pool}`)
      if (!overflow)
        return closed('workers.localClosed is true and workers.overflowPool is unset: not launched')
      return { pool: overflow, why: 'workers.localClosed is true' }
    }
    const here = localUp(f.boxes, f.config)
    if (here >= w.localOnlyMax)
      return {
        pool: '',
        why: 'workers.localOnlyMax reached',
        refusal: new LaunchRefusal(
          'busy',
          'manager.yaml workers.localOnlyMax',
          `${here} boxes besides the long-lived ones run on ${w.localPool}, and workers.localOnlyMax is ${w.localOnlyMax}: a ${a.skill} box waits until one finishes`,
        ),
      }
    return {
      pool: '',
      why: a.ownerLocal
        ? `the owner allowed it on ${w.localPool} (${here + 1} of ${w.localOnlyMax})`
        : `a local-only job (${here + 1} of ${w.localOnlyMax} on ${w.localPool})`,
    }
  }
  if (!pool && !a.ignoreLoad) {
    // At most workers.localMax worker boxes run here at once (owner,
    // 2026-11-23: "can we just limit running workers to 12 on local?"); past
    // that, they overflow too.
    const here = capacity(f.boxes, f.config, f.self).local
    if (here >= w.localMax) why = `${here} worker boxes run here, workers.localMax is ${w.localMax}`
    else if (Math.trunc(f.host.load1) > f.config.disk.maxLoad)
      why = `load average ${f.host.load1} is above ${f.config.disk.maxLoad} (disk.maxLoad)`
    else if (f.host.freeGiB < f.config.disk.minFreeGiB)
      why = `free disk ${f.host.freeGiB}G is under ${f.config.disk.minFreeGiB}G (disk.minFreeGiB)`
    // Every new worker box goes to the overflow pool, whatever the load
    // (owner, 2026-11-24: "can we process everything now and just put all new
    // boxes on archil from now on?"); workers.overflowFirst: false brings back
    // local-first.
    if (!why && !local && w.overflowFirst && overflow) why = 'workers.overflowFirst is true'
    if (why) {
      if (local) {
        const what = `a ${a.skill} box${a.issue ? ` for a live run or #${a.issue}` : ''}`
        return busy(
          `${why}, and ${what} stays on this host: no launch until it recovers (or --ignore-load)`,
        )
      }
      if (!overflow)
        return busy(`${why}, and workers.overflowPool is unset: no new boxes until it recovers`)
      pool = overflow
    }
  }
  // Local launches at least workers.localGapSeconds apart: a box adds its
  // build load a minute or two after it starts, so ten launched in a row all
  // pass the load check and then take the host to load 600 (2026-11-25).
  // Inside the gap a worker job overflows; anything else waits.
  if (!pool && !a.ignoreLoad && f.lastLocalLaunch !== undefined) {
    const ago = f.nowSec - f.lastLocalLaunch
    if (ago < w.localGapSeconds) {
      if (!local && overflow) {
        pool = overflow
        why = `last local launch ${ago}s ago (gap ${w.localGapSeconds}s)`
      } else {
        return {
          pool: '',
          why,
          refusal: new LaunchRefusal(
            'gap',
            'manager.yaml workers.localGapSeconds',
            `last local launch was ${ago}s ago; local launches are ${w.localGapSeconds}s apart: try again later`,
          ),
        }
      }
    }
  }
  return { pool, why }
}

/** The refusals docs/gates.md and manager.yaml call for, whatever the pool. */
export function gateRefusals(a: LaunchArgs, f: LaunchFacts, job: string): LaunchRefusal[] {
  const w = f.config.workers
  const out: LaunchRefusal[] = []
  if (w.stopped)
    out.push(
      new LaunchRefusal(
        'stopped',
        'manager.yaml workers.stopped',
        'workers.stopped is true in manager.yaml: the factory is stopped (/stop); only /start starts boxes again',
      ),
    )
  if (w.paused && !a.ignorePause && !(a.issue !== undefined && w.pausedExcept.includes(a.issue)))
    out.push(
      new LaunchRefusal(
        'paused',
        'manager.yaml workers.paused',
        `workers.paused is true in manager.yaml: no new boxes except issues in pausedExcept (${w.pausedExcept.join(',')})`,
      ),
    )
  const n = capacity(f.boxes, f.config, f.self)
  if (CAPACITY_JOBS.includes(job) && n.workers >= w.max)
    out.push(
      new LaunchRefusal(
        'max',
        'manager.yaml workers.max',
        `${n.workers} workers running or starting, workers.max is ${w.max}`,
      ),
    )
  if (job === 'triage' && n.triage >= w.triageMax)
    out.push(
      new LaunchRefusal(
        'triageMax',
        'manager.yaml workers.triageMax',
        `${n.triage} triage workers running or starting, workers.triageMax is ${w.triageMax}`,
      ),
    )
  // One worker per issue: a launch that errors can still make a box, and two
  // workers on one issue waste a slot and fight over the branch (workers, Launch).
  if (a.issue !== undefined && !SHARED_ISSUE_JOBS.includes(job)) {
    const holders = f.boxes.filter(
      (b) =>
        holdsIssue(b) &&
        b.tags.repo === a.repo &&
        b.tags.issue === String(a.issue) &&
        (!PR_JOBS.includes(job) || b.tags.job === job),
    )
    if (holders.length > 0)
      out.push(
        new LaunchRefusal(
          'held',
          'workers, Launch: one worker per issue',
          `${a.repo}#${a.issue} is held by ${holders.map((b) => `discobox:///${b.id} (${b.tags.job ?? 'no job'}, ${b.state})`).join(', ')}: one worker per issue`,
        ),
      )
  }
  if (!f.checkout.clean)
    out.push(
      new LaunchRefusal(
        'dirty',
        'CLAUDE.md, This repository is pushed, always',
        'worker-skills/ or roles/ has uncommitted changes: commit and push first (a launch installs the skills and binds the roles from this checkout, which must be the pushed main)',
      ),
    )
  else if (!f.checkout.atOriginMain)
    out.push(
      new LaunchRefusal(
        'unpushed',
        'CLAUDE.md, This repository is pushed, always',
        'HEAD is not origin/main: push (or pull) first',
      ),
    )
  if (!f.ghSecret)
    out.push(
      new LaunchRefusal(
        'credential',
        'workers, By hand: the GitHub secret',
        'no single delegated GitHub credential (discobox-access list): launch nothing and tell the owner',
      ),
    )
  return out
}

/**
 * The launch, computed. Throws LaunchUsageError for a launch that can't be
 * built as asked; returns every gate refusal alongside the plan, so a dry
 * run shows them all.
 */
export function planLaunch(
  a: LaunchArgs,
  f: LaunchFacts,
): { plan: LaunchPlan; refusals: LaunchRefusal[] } {
  const c = f.config
  const usage = (m: string) => new LaunchUsageError(m)
  if (!a.repo) throw usage('--repo is required')
  const skillRole = f.skillRole(a.skill)
  if (skillRole === undefined) throw usage(`no worker skill worker-skills/${a.skill}`)
  const repo = c.repos.find((r) => r.name === a.repo)
  if (!repo) throw usage(`${a.repo} is not in manager.yaml's repos`)

  // The base: --base, or the feature track whose epic lists the issue, or the
  // repository's default branch.
  let base = a.base ?? ''
  let track: number | undefined
  if (!base && a.issue !== undefined) {
    for (const t of c.tracks) {
      if (t.repo !== a.repo) continue
      if (mentions(f.epics.get(t.epic) ?? '', a.issue)) {
        base = t.branch
        track = t.epic
        break
      }
    }
  }
  base ||= repo.defaultBranch

  // Bug fixes run workers.bugHarness (owner, 2026-11-10). A repository's own
  // harness wins over both (owner, 2026-11-11: discobox-ai/review runs codex
  // for all its work), and --harness over everything.
  let harness = c.workers.harness
  let bugFix = false
  if (c.workers.bugHarness) {
    const labels = f.issue?.labels ?? []
    if (
      a.skill === 'fix-ci' ||
      (a.skill === 'deliver-issue' && labels.some((l) => l === 'type/bug' || l === 'type/flake'))
    ) {
      bugFix = true
      harness = c.workers.bugHarness
    }
  }
  if (repo.harness) {
    harness = repo.harness
    bugFix = false
  }
  if (a.harness) harness = a.harness

  const job = a.job || JOBS[a.skill] || a.skill
  // The factory's own boxes (the long-lived ones and Norm) run
  // workers.processHarness whatever the workers run; --harness still wins
  // (owner, 2026-12-07: "all workers to run codex harness, but ... manager
  // and factory process boxes to be claude").
  if (!a.harness && [...LONG_LIVED_JOBS, NORM_JOB].includes(job)) {
    harness = c.workers.processHarness
    bugFix = false
  }
  const role = a.role || skillRole
  if (!role) throw usage(`worker-skills/${a.skill} names no discobox.role; pass --role`)
  // Role `none` (cut-release): the box is bound nothing and asks the owner itself.
  if (role !== 'none' && !f.roleExists(role)) throw usage(`no roles/${role}.json`)
  let prompt = a.prompt ?? ''
  if (!prompt) {
    if (a.issue === undefined) throw usage('give -p PROMPT, or --issue N for the default prompt')
    prompt = defaultPrompt(a.skill, a.repo, a.issue) ?? ''
    if (!prompt) throw usage(`no default prompt for ${a.skill}: give -p PROMPT`)
  }
  // Every box on a security mirror loads the security skill beside its job
  // skill (workers, Security mirrors), whoever built the prompt.
  if (repo.mirrorOf && !prompt.includes(SECURITY_LINE)) prompt = `${prompt} ${SECURITY_LINE}`
  if (Buffer.byteLength(prompt) > MAX_PROMPT_BYTES)
    throw usage(`prompt is over ${MAX_PROMPT_BYTES} bytes; put the detail in the issue`)

  // A role that pushes takes the fork; triage and label roles don't.
  const fork = NO_PUSH.includes(role) ? '' : c.github.forkOwner
  // While a former bot's PRs finish, a pushing role also reaches its fork
  // (oldForkOwner in roles/github-deliver.json; owner, 2026-12-16): their
  // heads stay there, and the bot is a collaborator on it.
  const oldFork = fork ? (c.github.formerBots[0] ?? '') : ''
  const [owner, name] = a.repo.split('/') as [string, string]

  const pool = choosePool(a, f)
  const refusals = gateRefusals(a, f, job)
  if (pool.refusal) refusals.push(pool.refusal)

  const secret = f.ghSecret || '<no GitHub secret>'
  let bind = `${secret}:GH_TOKEN,policy=roles/${role}.json,owner=${owner},repo=${name}${fork ? `,forkOwner=${fork}` : ''}${oldFork ? `,oldForkOwner=${oldFork}` : ''}`
  // A security mirror's boxes get the mirror credential, never the ordinary
  // GitHub secret (roles/README.md, Security mirrors). transfer-fix is the
  // one job with both: the upstream's deliver role as GH_TOKEN, and the
  // mirror read as GH_SECURITY_TOKEN.
  const extraBinds: string[] = []
  if (repo.mirrorOf && role !== 'none') {
    const mirrorRole = role === 'github-deliver' ? 'github-security-work' : role
    if (!['github-security-work', 'github-triage'].includes(mirrorRole))
      throw usage(`${a.repo} is a security mirror: role ${role} isn't one a mirror box may hold`)
    const mirrorBind = (v: string) =>
      `${SECURITY_SECRET}:${v},policy=roles/${mirrorRole}.json,owner=${owner},repo=${name}`
    if (job === 'transfer-fix') {
      const [uo, un] = repo.mirrorOf.split('/') as [string, string]
      bind = `${secret}:GH_TOKEN,policy=roles/github-deliver.json,owner=${uo},repo=${un},forkOwner=${c.github.forkOwner}${oldFork ? `,oldForkOwner=${oldFork}` : ''}`
      extraBinds.push(mirrorBind('GH_SECURITY_TOKEN'))
    } else bind = mirrorBind('GH_TOKEN')
  }
  // Skills go in as a local directory, copied from this checkout (equal to
  // the pushed main, checked above). Given as discobox-ai/manager//worker-skills,
  // the pool fetches the private repository itself, and from inside a box the
  // CLI never lends it Git credentials: the box waits for its source forever
  // (2026-11-05).
  const runArgs = ['-d', '-H', harness, '--skills', f.skillsDir]
  if (pool.pool) runArgs.push('--pool', pool.pool)
  if (role !== 'none') runArgs.push('--bind', bind)
  for (const b of extraBinds) runArgs.push('--bind', b)
  // Provider credentials (manager.yaml providers), always narrowed to their hosts.
  for (const b of a.binds) {
    if (!b.includes('@') && !b.includes(',policy='))
      throw usage(
        '--bind takes SECRET:VAR@HOST[,HOST] or SECRET:VAR,policy=roles/<file>.json: name the hosts or the routes',
      )
    runArgs.push('--bind', b)
  }
  // A private repository's source never reaches a box launched from a box:
  // the pool fetches it, and the CLI can't lend this box's proxied GitHub
  // credential (2026-12-09: release-validation boxes sat "starting" for 40
  // minutes). Such a box starts with no source and clones the repository
  // itself with its own bound credential (worker skill, No source).
  const noSource = a.noSource || !!repo.private
  runArgs.push(noSource ? '--no-source' : `https://github.com/${a.repo}.git@${base}`)
  // Only public repositories: from inside a box the CLI lends no Git
  // credentials, so a private one never arrives.
  // The repository's own includes (manager.yaml), then the launch's.
  for (const inc of [...new Set([...(repo.includes ?? []), ...a.includes])]) {
    if (!inc.includes('/')) throw usage('-i takes OWNER/REPO[@REF]')
    runArgs.push('-i', `https://github.com/${inc}`)
  }
  runArgs.push('-p', prompt)

  const tags: Record<string, string> = { repo: a.repo, job }
  if (a.issue !== undefined) tags.issue = String(a.issue)
  if (a.pr !== undefined) tags.pr = String(a.pr)
  if (fork) tags.fork = fork
  tags.base = base
  if (pool.pool) tags.pool = pool.pool
  // Tells the worker to clone its repository at base itself (worker skill, No source).
  if (repo.private && !a.noSource) tags.clone = base
  const description = a.issue !== undefined ? `${name}#${a.issue}: ${f.issue?.title ?? ''}` : ''

  // In progress means a box (owner, 2026-11-16): set only here, after the box
  // exists, with a comment naming it. Exactly one status/* label
  // (docs/labels.md): every other one comes off.
  let relabel: LaunchPlan['relabel']
  if (a.issue !== undefined && !a.noLabel && (job === 'deliver' || job === 'adr')) {
    // Its status as the source has it (labels, or the project; src/status.ts).
    const others = (f.issue ? statusView(f.config, f.issue) : []).filter(
      (l) => l.startsWith('status/') && l !== 'status/in-progress',
    )
    relabel = { remove: others.includes('status/ready') ? others : ['status/ready', ...others] }
    const mode = statusMode(f.config)
    if (mode !== 'labels')
      relabel = {
        ...relabel,
        project: mode,
        ...(f.issue?.projectItemId ? { itemId: f.issue.projectItemId } : {}),
        ...(f.issue?.nodeId ? { contentId: f.issue.nodeId } : {}),
      }
  }

  return {
    plan: {
      args: a,
      job,
      role,
      harness,
      bugFix,
      pool: pool.pool,
      poolWhy: pool.why,
      base,
      track,
      fork,
      prompt,
      runArgs,
      tags,
      description,
      relabel,
    },
    refusals,
  }
}

export const inProgressComment = (job: string, id: string): string =>
  `**In progress:** a \`${job}\` worker is on this issue in discobox:///${id} (launched by the manager).`

const shq = (s: string): string =>
  /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`

/** The plan as the dry run prints it: the summary line, the command, and what follows. */
export function describePlan(p: LaunchPlan): string[] {
  const a = p.args
  const lines = [
    `pool=${p.pool || 'default'}${p.poolWhy ? ` (${p.poolWhy})` : ''} harness=${p.harness}${p.bugFix ? ' (bug fix)' : ''} job=${p.job} role=${p.role} fork=${p.fork} base=${p.base}${p.track ? ` track=#${p.track}` : ''}`,
    `discobox run ${p.runArgs.map(shq).join(' ')}`,
    `then: tag the box ${Object.entries(p.tags)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')}${p.description ? ` --description ${shq(p.description)}` : ''}`,
  ]
  if (p.relabel && a.issue !== undefined)
    lines.push(
      p.relabel.project === 'project'
        ? `then: status ${a.repo}#${a.issue} "In progress" in the Factory project, and comment naming the box`
        : `then: label ${a.repo}#${a.issue} +status/in-progress ${p.relabel.remove.map((l) => `-${l}`).join(' ')}${p.relabel.project === 'dual' ? ', set its project Status "In progress"' : ''}, and comment naming the box`,
    )
  return lines
}
