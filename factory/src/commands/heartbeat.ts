// factory heartbeat: one read of every box and each repository's GitHub
// state, every rule over it, the gates guard, then print (and with --apply,
// act). The watch skill runs it on every heartbeat.
import type { Config } from '../config.ts'
import type { Discobox } from '../discobox.ts'
import type { GitHub } from '../github.ts'
import type { Action, Deps, Failure, Refusal } from '../plan.ts'
import { dedupe, describe, enforceGates, executeAll } from '../plan.ts'
import { RULES } from '../rules/index.ts'
import type { Rule } from '../rules/index.ts'
import type { WakeLog } from '../state.ts'
import type { World } from '../world.ts'
import { WORKER_JOBS, isUp, readWorld } from '../world.ts'

export type Outcome = {
  actions: Action[]
  refused: Refusal[]
  failures: Failure[]
  errors: string[]
}

export function selectRules(only: string[] | undefined): readonly Rule[] {
  if (!only || only.length === 0) return RULES
  const unknown = only.filter((n) => !RULES.some((r) => r.name === n))
  if (unknown.length > 0) {
    throw new Error(
      `unknown rule ${unknown.join(', ')}: one of ${RULES.map((r) => r.name).join(', ')}`,
    )
  }
  return RULES.filter((r) => only.includes(r.name))
}

/** Running worker boxes, as workers.max counts them (workers, Power). */
export function runningCounts(w: World): { runningWorkers: number; runningTriage: number } {
  const up = w.boxes.filter(
    (b) => isUp(b) && (WORKER_JOBS as readonly string[]).includes(b.tags.job ?? ''),
  )
  return {
    runningWorkers: up.length,
    runningTriage: up.filter((b) => b.tags.job === 'triage').length,
  }
}

/** The plan for a world: every rule, one wake per box, then the gates guard. */
export function plan(w: World, rules: readonly Rule[]): { actions: Action[]; refused: Refusal[] } {
  const all = dedupe(rules.flatMap((r) => r.run(w)))
  const { kept, refused } = enforceGates(all, { config: w.config, ...runningCounts(w) })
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
}): Promise<Outcome> {
  const print = opts.print ?? ((l: string) => console.log(l))
  const rules = selectRules(opts.only)
  const w = await readWorld({
    config: opts.config,
    gh: opts.gh,
    dbx: opts.dbx,
    wakes: opts.wakes,
    now: opts.now,
  })
  const errors = [...w.unread].map(([repo, err]) => `${repo}: not read: ${err}`)
  for (const r of w.repos.values()) for (const t of r.truncated) errors.push(`${r.name}: ${t}`)
  const { actions, refused } = plan(w, rules)
  for (const a of actions) print(describe(a))
  for (const r of refused) print(`refused ${describe(r.action)}: ${r.reason}`)
  const failures = opts.apply
    ? await executeAll(actions, { gh: opts.gh, dbx: opts.dbx, wakes: opts.wakes, ...opts.timing })
    : []
  for (const f of failures) errors.push(`FAILED ${describe(f.action)}: ${f.error}`)
  return { actions, refused, failures, errors }
}
