// ready-launch: an issue that is status/ready with no live box gets its
// worker from the heartbeat itself, through the launch queue (owner,
// 2026-12-09: ready issues sat for hours with free slots while the loop
// launched by hand). Each queues one `factory launch next --repo R --issue
// N`, for that issue only (a bare next started another issue in its place),
// which routes the skill (triage, ADR, fast track, delivery) with all
// its gates; at most BATCH a run, so a backlog doesn't flood the pool.
//
// gates.md row: "`status/ready` and a free slot".
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import type { World } from '../world.ts'
import { boxesForIssue, isLive, mayLaunch } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'ready-launch'
export const BATCH = 5
/** A queued launch for an issue isn't queued again for this long (a slow launch can be untagged for a while). */
const AGAIN_MS = 6 * 3600 * 1000

function run(w: World): Action[] {
  const out: Action[] = []
  const bucket = Math.floor(w.now.getTime() / AGAIN_MS)
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      if (out.length >= BATCH) return out
      if (!i.labels.includes('status/ready')) continue
      if (boxesForIssue(w, repo.name, i.number).some(isLive)) continue
      const once = `ready:${repo.name}#${i.number}@${bucket}`
      if (w.wakes.has(once) || !mayLaunch(w, i.number)) continue
      out.push({
        kind: 'launch',
        rule: RULE,
        job: 'next',
        repo: repo.name,
        issue: i.number,
        argv: ['next', '--repo', repo.name, '--issue', String(i.number)],
        once,
        why: `status/ready with no box`,
        gate: GATES.readySlot,
      })
    }
  }
  return out
}

export const readyLaunch: Rule = { name: RULE, gates: [GATES.readySlot], run }
