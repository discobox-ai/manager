// The Action model. Every command computes a list of typed actions first,
// prints one line per action (what, why, and the docs/gates.md row it
// follows), and executes them only with --apply.
//
// Owner gates are types: there is no merge action, no credential approval,
// no push, and a PR label can only be built from an OpenPr. Anything
// gates.md sends to the owner is a `tellOwner` action, printed for
// manager-chat to relay, never an act. Judgement the loop keeps is a `flag`.
import type { Config } from './config.ts'
import type { Box, Discobox, WakeTiming } from './discobox.ts'
import { wake } from './discobox.ts'
import { sleep } from './exec.ts'
import type { Gate } from './gates.ts'
import type { GitHub, OpenPr } from './github.ts'
import { copySkills } from './skills.ts'
import type { ProjectStatus, StatusFind } from './status.ts'
import { routeStatus } from './status.ts'
import type { WakeLog } from './state.ts'
import { LONG_LIVED_JOBS, NORM_JOB, OWNER_JOBS } from './world.ts'

export type BoxRef = {
  id: string
  job: string
  repo: string
  issue: string
  pr: string
  /** Protected with `discobox protect`: never retired by a rule. */
  protected?: boolean
}

export const boxRef = (b: Box): BoxRef => ({
  id: b.id,
  job: b.tags.job ?? '',
  repo: b.tags.repo ?? '',
  issue: b.tags.issue ?? '',
  pr: b.tags.pr ?? '',
  ...(b.protected ? { protected: true } : {}),
})

/** What a label goes on: an issue, or a PR known to be open. */
export type LabelTarget =
  | { type: 'issue'; repo: string; number: number }
  | { type: 'pr'; repo: string; number: number; state: 'OPEN' }

export const prTarget = (pr: OpenPr): LabelTarget => ({
  type: 'pr',
  repo: pr.repo,
  number: pr.number,
  state: pr.state,
})

type Base = { rule: string; why: string; gate: Gate }

export type Action = Base &
  (
    | { kind: 'label'; target: LabelTarget; add: string[]; remove: string[] }
    /**
     * Set an issue's or PR's Status in the Factory project, adding it to the
     * project first when it isn't in it (src/status.ts). Rules say a status
     * change as a `label` action; routeStatus makes this from it, per
     * manager.yaml github.project. Only the project-sync rule builds one.
     */
    | {
        kind: 'setStatus'
        target: LabelTarget
        /** The project Status option, by name ("In progress"). */
        status: string
        /** The item, when it's in the project already. */
        itemId?: string
        /** The issue's or PR's node id, when read. */
        contentId?: string
      }
    | { kind: 'comment'; repo: string; number: number; body: string }
    | {
        kind: 'closeIssue'
        repo: string
        number: number
        reason: 'completed' | 'not_planned'
        comment: string
      }
    | { kind: 'retireBox'; box: BoxRef }
    /** Start the box if it sleeps, wait for its prompt, type one line. */
    | {
        kind: 'wakeBox'
        box: BoxRef
        line: string
        once?: string
        longLived?: boolean
        /** Running already: the wake starts nothing, so a pause doesn't hold it. */
        running?: boolean
        /**
         * A long-lived box being started: copy worker-skills/ in before the
         * line, so it re-arms from the skills on main (start §3c).
         */
        refreshSkills?: boolean
      }
    /**
     * Copy worker-skills/ into a running long-lived box and type it `line`.
     * Norm gets no line: only snapshots are ever typed into it.
     */
    | { kind: 'refreshSkills'; box: BoxRef; behind: number; line?: string }
    /**
     * Assign someone to an issue or open PR, or take them off. No rule may
     * (docs/labels.md, Assigned only when asked): the plan refuses it.
     */
    | { kind: 'assign'; target: LabelTarget; login: string; on: boolean }
    /** Give an open PR its issue's milestone (github skill, A PR carries its issue's milestone). */
    | { kind: 'setMilestone'; target: LabelTarget; milestone: { number: number; title: string } }
    /** Start a box and type nothing (Norm: only snapshots are ever typed into it). */
    | { kind: 'startBox'; box: BoxRef; longLived: true }
    /**
     * Copy a snapshot into Norm's inbox and type its one line, the only
     * thing ever typed into Norm (long-lived.md: its posting rules are the
     * owner's). The line is built from these fields, never given.
     */
    | { kind: 'sendSnapshot'; box: BoxRef; local: string; stamp: string; word: SnapshotWord }
    /**
     * A launch: queued for the background launch runner (launchqueue.ts),
     * which runs `factory launch <argv> --apply` with all its gates (owner,
     * 2026-12-09). `once` keeps it from being queued twice; `pr` names the PR
     * a review is for.
     */
    | {
        kind: 'launch'
        job: string
        repo: string
        issue: number
        pr?: number
        argv?: string[]
        once?: string
      }
    /** For the loop to judge: printed, never executed. */
    | { kind: 'flag'; subject: string; what: string }
    /** For the owner, through manager-chat: printed, never executed. */
    | { kind: 'tellOwner'; subject: string; what: string }
    /**
     * Post one line to the owner's Slack channel (#factory),
     * once per `once` key: recorded only when it was posted.
     */
    | { kind: 'notify'; text: string; once: string }
  )

export type Kind = Action['kind']

export type SnapshotWord = 'New snapshot' | 'Status update'

/** Norm's inbox file for a stamp (`20261130T1737Z`), under its home. */
export const snapshotPath = (stamp: string): string => {
  if (!/^\d{8}T\d{4}Z$/.test(stamp)) throw new Error(`not a snapshot stamp: ${stamp}`)
  return `norm/inbox/${stamp}.md`
}

/** The one line typed into Norm's box. */
export const snapshotLine = (word: SnapshotWord, stamp: string): string =>
  `${word}: ~/${snapshotPath(stamp)}`

/** `discobox#12` for an issue or PR, the form the owner reads (CLAUDE.md). */
export const ref = (repo: string, n: number | string): string => `${repo.split('/').pop()}#${n}`
export const boxName = (b: BoxRef): string => `discobox:///${b.id}`

export function describe(a: Action): string {
  let what: string
  switch (a.kind) {
    case 'label': {
      const ch = [...a.add.map((l) => `+${l}`), ...a.remove.map((l) => `-${l}`)].join(' ')
      what = `label ${a.target.type === 'pr' ? 'PR ' : ''}${ref(a.target.repo, a.target.number)} ${ch}`
      break
    }
    case 'setStatus':
      what = `status ${a.target.type === 'pr' ? 'PR ' : ''}${ref(a.target.repo, a.target.number)} ${JSON.stringify(a.status)}${a.itemId ? '' : ', adding it to the project'}`
      break
    case 'comment':
      what = `comment on ${ref(a.repo, a.number)}: ${JSON.stringify(a.body)}`
      break
    case 'closeIssue':
      what = `close ${ref(a.repo, a.number)} as ${a.reason}, commenting ${JSON.stringify(a.comment)}`
      break
    case 'retireBox':
      what = `retire ${boxName(a.box)} (${a.box.job} ${ref(a.box.repo, a.box.issue)})`
      break
    case 'wakeBox':
      what = `wake ${boxName(a.box)} (${a.box.job} ${ref(a.box.repo, a.box.issue || '-')}): ${JSON.stringify(a.line)}`
      break
    case 'startBox':
      what = `start ${boxName(a.box)} (${a.box.job})`
      break
    case 'refreshSkills':
      what = `copy worker-skills/ into ${boxName(a.box)} (${a.box.job}, ${a.behind} skills behind)${a.line ? `: ${JSON.stringify(a.line)}` : ', typing nothing'}`
      break
    case 'assign':
      what = `${a.on ? 'assign' : 'unassign'} ${a.login} ${a.on ? 'to' : 'from'} ${a.target.type === 'pr' ? 'PR ' : ''}${ref(a.target.repo, a.target.number)}`
      break
    case 'setMilestone':
      what = `milestone PR ${ref(a.target.repo, a.target.number)} ${JSON.stringify(a.milestone.title)}`
      break
    case 'sendSnapshot':
      what = `send ${boxName(a.box)} (${a.box.job}) ${a.local} and type ${JSON.stringify(snapshotLine(a.word, a.stamp))}`
      break
    case 'launch':
      what = `launch ${a.job} for ${ref(a.repo, a.pr ?? a.issue)}`
      break
    case 'flag':
      what = `check ${a.subject}: ${a.what}`
      break
    case 'tellOwner':
      what = `tell the owner ${a.subject}: ${a.what}`
      break
    case 'notify':
      what = `post to the owner's channel: ${a.text}`
      break
  }
  return `${a.rule}: ${what}  (${a.why}; gates: ${a.gate})`
}

// ---------------------------------------------------------------- gates guard

export type GuardContext = {
  config: Config
  /** Worker boxes running or starting now (workers, Power: Capacity). */
  runningWorkers: number
  runningTriage: number
}

export type Refusal = { action: Action; reason: string }

const OWNER: readonly string[] = OWNER_JOBS
const LONG_LIVED: readonly string[] = [...LONG_LIVED_JOBS, NORM_JOB]

// A refresh only reaches a running box, but `discobox exec` and `cp` start
// a stopped one: held with the rest.
const startsBoxes = (a: Action): boolean =>
  a.kind === 'wakeBox' ||
  a.kind === 'startBox' ||
  a.kind === 'launch' ||
  a.kind === 'sendSnapshot' ||
  a.kind === 'refreshSkills'

/**
 * The backstop under every rule: refuses what the owner's switches and the
 * capacity limits forbid, whatever a rule computed.
 */
export function enforceGates(
  actions: Action[],
  ctx: GuardContext,
): { kept: Action[]; refused: Refusal[] } {
  const w = ctx.config.workers
  const kept: Action[] = []
  const refused: Refusal[] = []
  let running = ctx.runningWorkers
  let triage = ctx.runningTriage
  for (const a of actions) {
    const no = (reason: string) => refused.push({ action: a, reason })
    if (w.stopped && startsBoxes(a)) {
      no('workers.stopped: the factory is stopped; only /start starts boxes')
      continue
    }
    if ((a.kind === 'wakeBox' || a.kind === 'retireBox') && OWNER.includes(a.box.job)) {
      no(`${a.box.job} is the owner's own box: only the owner starts or retires it`)
      continue
    }
    if (a.kind === 'wakeBox' && a.box.job === NORM_JOB) {
      no(
        "only snapshots are typed into Norm's box: its posting rules are the owner's (long-lived.md)",
      )
      continue
    }
    if (a.kind === 'sendSnapshot' && a.box.job !== NORM_JOB) {
      no('a snapshot goes only to the Norm box (job=norm)')
      continue
    }
    if (a.kind === 'refreshSkills' && !LONG_LIVED.includes(a.box.job)) {
      no(
        'the heartbeat refreshes only long-lived boxes (`factory refresh-skills <box>` for others)',
      )
      continue
    }
    if (a.kind === 'refreshSkills' && a.box.job === NORM_JOB && a.line !== undefined) {
      no("only snapshots are typed into Norm's box: its skills are copied, nothing typed")
      continue
    }
    // A protected box is kept on purpose, and rm refuses it anyway (it
    // timed out each heartbeat, 2027-01-01: #2923's evidence box). Dropped
    // quietly, not refused, so it isn't a line on every heartbeat.
    if (a.kind === 'retireBox' && a.box.protected) continue
    if (a.kind === 'retireBox' && LONG_LIVED.includes(a.box.job)) {
      no('a long-lived box is never retired (workers, long-lived.md)')
      continue
    }
    // No rule assigns anyone (owner, 2026-12-11: "You should not assign
    // anyone to an issue unless you are asked to"): only `factory assign`,
    // when an owner or co-owner asks, which doesn't go through a plan.
    if (a.kind === 'assign') {
      no(
        'the manager assigns no one unless an owner or co-owner asks (docs/labels.md, Assigned only when asked): scripts/factory assign',
      )
      continue
    }
    if (
      (a.kind === 'label' || a.kind === 'setMilestone' || a.kind === 'setStatus') &&
      a.target.type === 'pr' &&
      a.target.state !== 'OPEN'
    ) {
      no('never label a merged or closed PR (github skill, Closing)')
      continue
    }
    if (w.paused) {
      const issue =
        a.kind === 'launch'
          ? a.issue
          : a.kind === 'wakeBox' && !a.longLived && !a.running
            ? Number(a.box.issue)
            : NaN
      if (
        (a.kind === 'launch' || (a.kind === 'wakeBox' && !a.longLived && !a.running)) &&
        !w.pausedExcept.includes(issue)
      ) {
        no('workers.paused: only pausedExcept issues are worked')
        continue
      }
    }
    if (a.kind === 'launch') {
      if (running >= w.max) {
        no(`workers.max (${w.max}) running`)
        continue
      }
      if (a.job === 'triage' || a.job === 'triage-issue') {
        if (triage >= w.triageMax) {
          no(`workers.triageMax (${w.triageMax}) running`)
          continue
        }
        triage++
      }
      running++
    }
    kept.push(a)
  }
  return { kept, refused }
}

/**
 * One wake per box per run, the first rule's line; and no wake or start for
 * a box being retired in the same run.
 */
export function dedupe(actions: Action[]): Action[] {
  const retired = new Set(actions.flatMap((a) => (a.kind === 'retireBox' ? [a.box.id] : [])))
  const woken = new Set<string>()
  const seen = new Set<string>()
  return actions.filter((a) => {
    if (a.kind !== 'wakeBox' && a.kind !== 'startBox' && a.kind !== 'sendSnapshot') {
      // The same act twice (two boxes on one issue): once.
      const key = describe({ ...a, why: '', rule: '' })
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }
    if (retired.has(a.box.id) || woken.has(a.box.id)) return false
    woken.add(a.box.id)
    return true
  })
}

// ------------------------------------------------------------------ execute

export type Deps = {
  gh: GitHub
  dbx: Discobox
  wakes: WakeLog
  gapMs?: number
  wakeTiming?: WakeTiming
  /**
   * worker-skills/, when it may be copied (it's what origin/main has).
   * Unset: a refresh fails, and a long-lived start re-arms without one.
   */
  skillsDir?: string
  /** Queues a launch for the background runner; unset, a launch fails. */
  enqueueLaunch?: (argv: string[], key: string) => void
  /**
   * Posts a line to the owner's Slack channel; false when it couldn't (no
   * token), so the `once` key isn't spent. Unset: nothing is posted.
   */
  notify?: (text: string) => Promise<boolean>
  /** Sets project Status (src/status.ts); unset, a setStatus fails. */
  projects?: ProjectStatus
}

export type Failure = { action: Action; error: string }

export async function execute(a: Action, deps: Deps): Promise<void> {
  switch (a.kind) {
    case 'label':
      if (a.add.length > 0) await deps.gh.addLabels(a.target.repo, a.target.number, a.add)
      for (const l of a.remove) await deps.gh.removeLabel(a.target.repo, a.target.number, l)
      return
    case 'setStatus':
      if (!deps.projects) throw new Error('no project writer: github.project is off, or not read')
      await deps.projects.set(a.target, a.status, { itemId: a.itemId, contentId: a.contentId })
      return
    case 'comment':
      return deps.gh.comment(a.repo, a.number, a.body)
    case 'closeIssue':
      // Comment first, then close (github skill, Closing).
      await deps.gh.comment(a.repo, a.number, a.comment)
      return deps.gh.closeIssue(a.repo, a.number, a.reason)
    case 'retireBox':
      return deps.dbx.rm(a.box.id)
    case 'wakeBox': {
      const dir = a.refreshSkills ? deps.skillsDir : undefined
      await wake(
        deps.dbx,
        a.box.id,
        a.line,
        deps.wakeTiming,
        dir ? () => copySkills(deps.dbx, a.box.id, dir) : undefined,
      )
      if (a.once) deps.wakes.record(a.once)
      return
    }
    case 'refreshSkills':
      if (!deps.skillsDir) throw new Error('worker-skills/ is not what origin/main has: push first')
      await copySkills(deps.dbx, a.box.id, deps.skillsDir)
      if (a.line) await wake(deps.dbx, a.box.id, a.line, deps.wakeTiming)
      return
    case 'assign':
      return a.on
        ? deps.gh.addAssignee(a.target.repo, a.target.number, a.login)
        : deps.gh.removeAssignee(a.target.repo, a.target.number, a.login)
    case 'setMilestone':
      return deps.gh.setMilestone(a.target.repo, a.target.number, a.milestone.number)
    case 'startBox':
      return deps.dbx.start(a.box.id)
    case 'sendSnapshot':
      await deps.dbx.cp([a.local], `${a.box.id}:${snapshotPath(a.stamp)}`)
      await deps.dbx.send(a.box.id, snapshotLine(a.word, a.stamp))
      await deps.dbx.sendKey(a.box.id, 'Enter')
      return
    case 'launch':
      if (!deps.enqueueLaunch || !a.argv || !a.once)
        throw new Error('no launch queue: `scripts/factory launch` launches it')
      deps.enqueueLaunch(a.argv, a.once)
      deps.wakes.record(a.once)
      return
    case 'notify':
      if (deps.notify && (await deps.notify(a.text))) deps.wakes.record(a.once)
      return
    case 'flag':
    case 'tellOwner':
      return
  }
}

/**
 * Actions that wait on a box (a start, a wake, a copy in, a snapshot): each
 * can take minutes to time out on a box that won't answer.
 */
const waitsOnBox = (a: Action): boolean =>
  a.kind === 'startBox' ||
  a.kind === 'wakeBox' ||
  a.kind === 'refreshSkills' ||
  a.kind === 'sendSnapshot'

/**
 * Runs each action, the quick ones first (labels, comments, closes,
 * assignments, archiving) and then those that wait on a box, each group in
 * its own order. A box that won't answer can only delay other box actions,
 * never a label or a triage verdict (2026-12-05: wakes timing out on broken
 * boxes used up the heartbeat's 840 s, and a verdict sat unapplied).
 */
// A failure is recorded and the rest carry on.
export async function executeAll(actions: Action[], deps: Deps): Promise<Failure[]> {
  const failures: Failure[] = []
  let started = false
  const ordered = [...actions.filter((a) => !waitsOnBox(a)), ...actions.filter(waitsOnBox)]
  for (const a of ordered) {
    if (a.kind === 'flag' || a.kind === 'tellOwner') continue
    // Boxes start one at a time, a few seconds apart (start §3c).
    const boxy = a.kind === 'startBox' || a.kind === 'wakeBox' || a.kind === 'refreshSkills'
    if (boxy && started) await sleep(deps.gapMs ?? 5_000)
    try {
      await execute(a, deps)
      if (boxy) started = true
    } catch (e) {
      failures.push({ action: a, error: (e as Error).message })
    }
  }
  return failures
}

/**
 * A command's plan, carried out: the gates guard, one line per action (and
 * per refusal), then, with --apply, each action in order. Returns the
 * failures, printed as FAILED lines by the caller's printErr.
 */
export async function carryOut(
  actions: Action[],
  opts: {
    guard: GuardContext
    apply: boolean
    deps: Deps
    print: (line: string) => void
    printErr: (line: string) => void
    /** The items' current status, for routing status changes to the project. */
    find?: StatusFind
  },
): Promise<{ kept: Action[]; refused: Refusal[]; failures: Failure[] }> {
  const routed = routeStatus(actions, opts.guard.config, opts.find)
  const { kept, refused } = enforceGates(dedupe(routed), opts.guard)
  for (const a of kept) opts.print(describe(a))
  for (const r of refused) opts.print(`refused ${describe(r.action)}: ${r.reason}`)
  if (!opts.apply) {
    if (kept.some((a) => a.kind !== 'flag' && a.kind !== 'tellOwner'))
      opts.printErr('(dry run: --apply acts on the lines above)')
    return { kept, refused, failures: [] }
  }
  const failures = await executeAll(kept, opts.deps)
  for (const f of failures) opts.printErr(`FAILED ${describe(f.action)}: ${f.error}`)
  return { kept, refused, failures }
}
