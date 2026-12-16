// blocked-stale: an issue labelled status/blocked for 3 days or more with
// no comment since. What it waits on may have closed or merged without
// anything unblocking it (2026-12-08: a sweep found four such; 20 of 53
// blocked issues untouched for a week). Flags it for the loop to read and
// either set ready or note the blocker. Nothing here reads bodies, so the
// judgement is the loop's.
//
// gates.md row: "An issue has sat `status/blocked` for 3 days".
import { hasStatus, statusEventsOf, statusWord } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'blocked-stale'
const LABEL = 'status/blocked'
const AFTER_MS = 3 * 86_400_000
/** At most this many a run, oldest first: a backlog to work through, not a wall of flags. */
export const BATCH = 5

function run(w: World): Action[] {
  const found: { since: number; act: Action }[] = []
  const now = w.now.getTime()
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      if (!hasStatus(w.config, i, LABEL)) continue
      const set = statusEventsOf(w.config, i)
        .filter((e) => e.label === LABEL)
        .map((e) => Date.parse(e.at))
        .sort((a, b) => b - a)[0]
      // No label event in the last twenty: labelled long ago, so the comments decide.
      const since = Math.max(set ?? 0, ...i.comments.map((c) => Date.parse(c.at)))
      if (now - since < AFTER_MS) continue
      found.push({
        since,
        act: {
          kind: 'flag',
          rule: RULE,
          subject: ref(repo.name, i.number),
          what: `${statusWord(w.config, LABEL)} with nothing since ${new Date(since).toISOString().slice(0, 10)}: read what it waits on; if that is done, set it ${statusWord(w.config, 'status/ready')} (or wake its box), else comment the blocker's state`,
          why: 'blocked for 3 days',
          gate: GATES.blockedStale,
        },
      })
    }
  }
  return found
    .sort((a, b) => a.since - b.since)
    .slice(0, BATCH)
    .map((f) => f.act)
}

export const blockedStale: Rule = { name: RULE, gates: [GATES.blockedStale], run }
