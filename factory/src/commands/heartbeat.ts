// factory heartbeat: one read of every box and each repository's GitHub
// state, every rule over it, the gates guard, then print (and with --apply,
// act). The watch skill runs it on every heartbeat.
import type { Config } from '../config.ts'
import type { Box, Discobox } from '../discobox.ts'
import type { GitHub } from '../github.ts'
import type { Action, Deps, Failure, Refusal } from '../plan.ts'
import { dedupe, describe, enforceGates, executeAll } from '../plan.ts'
import { RULES } from '../rules/index.ts'
import type { Rule } from '../rules/index.ts'
import type { SkillsView } from '../skills.ts'
import type { WakeLog } from '../state.ts'
import type { World } from '../world.ts'
import { selfId } from '../discobox.ts'
import type { Host } from '../world.ts'
import { capacity, itemOf, readWorld } from '../world.ts'
import type { ProjectStatus, StatusItem } from '../status.ts'
import { projectStatusFor, routeStatus, statusSource, statusesOf } from '../status.ts'
import type { AliveLog } from './alive.ts'

export type Outcome = {
  actions: Action[]
  refused: Refusal[]
  failures: Failure[]
  errors: string[]
}

/**
 * Rules taken out, still accepted by --only so a monitor naming one keeps
 * running: owner-attention (owner, 2026-12-11: assign no one unless asked).
 */
const RETIRED = ['owner-attention']

export function selectRules(only: string[] | undefined): readonly Rule[] {
  if (!only || only.length === 0) return RULES
  const unknown = only.filter((n) => !RULES.some((r) => r.name === n) && !RETIRED.includes(n))
  if (unknown.length > 0) {
    throw new Error(
      `unknown rule ${unknown.join(', ')}: one of ${RULES.map((r) => r.name).join(', ')}`,
    )
  }
  return RULES.filter((r) => only.includes(r.name))
}

/** Running worker boxes, as workers.max counts them (workers, Power). */
export function runningCounts(
  w: World,
  self = '',
): { runningWorkers: number; runningTriage: number } {
  const c = capacity(w.boxes, w.config, self)
  return { runningWorkers: c.workers, runningTriage: c.triage }
}

/**
 * The world with the label changes these actions make, for the late rules;
 * with status from the project, its status label changes as the Status they
 * set (src/status.ts).
 */
export function withLabels(w: World, actions: Action[]): World {
  const changed = new Map<string, { add: string[]; remove: string[] }>()
  for (const a of actions) {
    if (a.kind !== 'label') continue
    const k = `${a.target.repo}#${a.target.number}`
    const c = changed.get(k) ?? { add: [], remove: [] }
    c.add.push(...a.add)
    c.remove.push(...a.remove)
    changed.set(k, c)
  }
  if (changed.size === 0) return w
  const project = statusSource(w.config) === 'project'
  const relabel = <T extends { repo: string; number: number } & StatusItem>(x: T): T => {
    const c = changed.get(`${x.repo}#${x.number}`)
    if (!c) return x
    const labels = [...x.labels.filter((l) => !c.remove.includes(l)), ...c.add]
    if (!project || x.projectItemId === undefined) return { ...x, labels: [...new Set(labels)] }
    const before = statusesOf(w.config, x)
    const after = [
      ...before.filter((l) => !c.remove.includes(l)),
      ...c.add.filter((l) => l.startsWith('status/')),
    ]
    return { ...x, labels: [...new Set(labels)], projectStatus: projectStatusFor(after) }
  }
  const repos = new Map(
    [...w.repos].map(([n, r]) => [
      n,
      { ...r, prs: r.prs.map(relabel), issues: r.issues.map(relabel) },
    ]),
  )
  return { ...w, repos }
}

/** The plan for a world: every rule, one wake per box, then the gates guard. */
export function plan(
  w: World,
  rules: readonly Rule[],
  self = '',
): { actions: Action[]; refused: Refusal[] } {
  const early = rules.filter((r) => !r.late).flatMap((r) => r.run(w))
  const late = rules.filter((r) => r.late).flatMap((r) => r.run(withLabels(w, early)))
  // Status label changes go to the Factory project too, or instead (src/status.ts).
  const routed = routeStatus([...early, ...late], w.config, (repo, n) => itemOf(w, repo, n))
  const all = dedupe(routed)
  const { kept, refused } = enforceGates(all, { config: w.config, ...runningCounts(w, self) })
  return { actions: kept, refused }
}

export async function heartbeat(opts: {
  config: Config
  gh: GitHub
  dbx: Discobox
  wakes: WakeLog
  only?: string[]
  apply: boolean
  now?: Date
  print?: (line: string) => void
  /** Test hooks: the gap between box starts and the prompt wait. */
  timing?: Pick<Deps, 'gapMs' | 'wakeTiming'>
  /**
   * The long-lived boxes' skills, read only when the `skills` rule runs,
   * and worker-skills/ to copy from (only when the view isn't blocked).
   */
  skills?: { read: (boxes: Box[]) => Promise<SkillsView>; dir: string }
  /** This host's load and disk; unset, the liveness rule starts no local box. */
  host?: Host
  /** Where a full applied run records itself for `factory alive`; unset, nothing is written. */
  alive?: AliveLog
  /** Queues a launch for the background runner (launchqueue.ts); unset, launches fail. */
  enqueueLaunch?: (argv: string[], key: string) => void
  /** Posts to the owner's Slack channel; false when it couldn't. Unset: nothing posts. */
  notify?: (text: string) => Promise<boolean>
  /** Sets project Status, while manager.yaml github.project writes it (src/status.ts). */
  projects?: ProjectStatus
}): Promise<Outcome> {
  const print = opts.print ?? ((l: string) => console.log(l))
  const rules = selectRules(opts.only)
  const w = await readWorld({
    config: opts.config,
    gh: opts.gh,
    dbx: opts.dbx,
    wakes: opts.wakes,
    now: opts.now,
    host: opts.host,
    skills: rules.some((r) => r.name === 'skills') ? opts.skills?.read : undefined,
  })
  // Copy only what origin/main has; a long-lived start re-arms without it otherwise.
  const skillsDir = opts.skills && !w.skills?.blocked ? opts.skills.dir : undefined
  const errors = [...w.unread].map(([repo, err]) => `${repo}: not read: ${err}`)
  for (const r of w.repos.values()) for (const t of r.truncated) errors.push(`${r.name}: ${t}`)
  const { actions, refused } = plan(w, rules, selfId())
  for (const a of actions) print(describe(a))
  for (const r of refused) print(`refused ${describe(r.action)}: ${r.reason}`)
  // A full applied run is the loop's heartbeat: `factory alive` checks it ran,
  // and that no flag has gone unhandled for hours. Recorded before acting, so
  // a long run (many wakes) killed part way still counts.
  if (opts.apply && rules === RULES && opts.alive)
    opts.alive.record(
      w.now,
      actions.flatMap((a) => (a.kind === 'flag' ? [`${a.rule} ${a.subject}`] : [])),
    )
  const failures = opts.apply
    ? await executeAll(actions, {
        gh: opts.gh,
        dbx: opts.dbx,
        wakes: opts.wakes,
        skillsDir,
        enqueueLaunch: opts.enqueueLaunch,
        notify: opts.notify,
        projects: opts.projects,
        ...opts.timing,
      })
    : []
  for (const f of failures) errors.push(`FAILED ${describe(f.action)}: ${f.error}`)

  return { actions, refused, failures, errors }
}
