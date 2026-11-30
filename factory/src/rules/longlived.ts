// longlived: every long-lived box is running (workers, long-lived.md). A
// box that is down is started, one at a time, and typed the re-arm line,
// since a start loses its watches (start §3c; 2026-11-24: all of them sat
// stopped after a restart, and nothing reached in-review). Found by job
// tag, not by id, so a relaunched box is checked too. The start copies
// worker-skills/ in before the line (when it's what origin/main has), so a
// box re-arms from the skills on main.
//
// Never started: a box tagged `held` (off on purpose until the owner says;
// 2026-11-26). Norm is left out of the heartbeat: it sleeps 01:00-16:00 UTC
// by itself, only snapshots are ever typed into it, and only the owner
// starts it; `factory start-boxes` (/start) starts it outside its sleep.
//
// Not a gates.md row: long-lived boxes are infrastructure. Their rules are
// in workers, long-lived.md, and start §3c.
import { GATES } from '../gates.ts'
import type { Box } from '../discobox.ts'
import type { Action } from '../plan.ts'
import { boxRef } from '../plan.ts'
import type { World } from '../world.ts'
import { LONG_LIVED_JOBS, NORM_JOB, isLive, isUp } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'longlived'

export const REARM =
  "The factory restarted. Your monitors, watches and background processes are gone. Your skills may have changed on main, and the current ones are in ~/.claude/skills: re-read your skill and the worker skill, re-arm everything they say (§ Watch / § Watching), rescan, and carry on. Don't redo anything already done."

/** Norm sleeps 01:00-16:00 UTC by itself: never started then. */
export const normAsleep = (now: Date): boolean => now.getUTCHours() >= 1 && now.getUTCHours() < 16

export function down(w: World, opts: { norm: boolean }): Box[] {
  return w.boxes.filter(
    (b) =>
      ((LONG_LIVED_JOBS as readonly string[]).includes(b.tags.job ?? '') ||
        (opts.norm && b.tags.job === NORM_JOB)) &&
      isLive(b) &&
      !isUp(b),
  )
}

export function startActions(w: World, opts: { norm: boolean }): Action[] {
  if (w.config.workers.stopped) return []
  const out: Action[] = []
  for (const b of down(w, opts)) {
    const why = `${b.tags.job} ${b.tags.repo ?? ''} is ${b.state}`.replace('  ', ' ')
    if ('held' in b.tags) continue
    if (b.tags.job === NORM_JOB) {
      if (normAsleep(w.now)) continue
      out.push({
        kind: 'startBox',
        rule: RULE,
        box: boxRef(b),
        longLived: true,
        why,
        gate: GATES.longLived,
      })
      continue
    }
    out.push({
      kind: 'wakeBox',
      rule: RULE,
      box: boxRef(b),
      line: REARM,
      longLived: true,
      refreshSkills: true,
      why,
      gate: GATES.longLived,
    })
  }
  return out
}

export const longlived: Rule = {
  name: RULE,
  gates: [GATES.longLived],
  run: (w) => startActions(w, { norm: false }),
}
