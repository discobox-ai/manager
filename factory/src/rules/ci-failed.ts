// ci-failed: a PR of ours out of draft whose checks failed, and whose
// worker is stopped (or idle at its prompt): start it again on fix-ci.
// gates.md row: "A PR's CI fails and its worker is stopped". A draft is
// stuck-drafts' (its nudge says to fix anything red).
//
// Once per head: factory-wakes.json records `ci-failed:<repo>#<pr>@<sha>`,
// so a worker that went back to sleep on the same red head isn't woken
// every heartbeat. If it can't make it green it says so (tagging itself
// blocked or needs-input), and the owner's "Look at it" is the loop's to
// relay. A box tagged blocked or needs-input is not woken.
import { hasStatus } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { closedHere, heldBy, isBot, mayWake, prWorker, wakeable } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'ci-failed'

export const fixLine = (pr: number, sha: string): string =>
  `PR #${pr}'s checks failed at ${sha.slice(0, 7)}: fix them (the fix-ci skill), push, and carry on.`

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (pr.isDraft || !isBot(w, pr.author) || (pr.ci !== 'FAILURE' && pr.ci !== 'ERROR')) continue
      if (hasStatus(w.config, pr, 'status/paused')) continue
      const key = `ci-failed:${repo.name}#${pr.number}@${pr.headOid}`
      if (w.wakes.has(key)) continue
      const b = prWorker(w, pr)
      const name = ref(repo.name, pr.number)
      if (!b) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `checks failed at ${pr.headOid.slice(0, 7)} and no box holds it: launch a fix-ci worker`,
          why: 'CI failed',
          gate: GATES.ciFailed,
        })
        continue
      }
      // Its worker down on a closed Default pool can't be woken: a red PR
      // sat so for days (2026-12-09, #1618, the archil hostname fix).
      if (closedHere(w, b)) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `checks failed at ${pr.headOid.slice(0, 7)} and its worker discobox:///${b.id} is down on ${w.config.workers.localPool} (workers.localClosed): launch a fix-ci worker`,
          why: 'CI failed',
          gate: GATES.ciFailed,
        })
        continue
      }
      if (heldBy(b) || !mayWake(w, b) || !wakeable(b)) continue
      out.push({
        kind: 'wakeBox',
        rule: RULE,
        box: boxRef(b),
        line: fixLine(pr.number, pr.headOid),
        once: key,
        why: `${name}'s checks ${pr.ci.toLowerCase()} at ${pr.headOid.slice(0, 7)}, its worker ${b.state === 'running' ? 'idle' : b.state}`,
        gate: GATES.ciFailed,
      })
    }
  }
  return out
}

export const ciFailed: Rule = { name: RULE, gates: [GATES.ciFailed], run }
