// process-missing: a bot PR whose latest Process check, at its current head,
// says **Process check: missing**. The pr-check box listed what the worker
// owes, but the worker had already tagged itself ready and slept, and
// nothing woke it (2026-12-08: 14 green PRs sat so, some since 2026-11-25).
// Wakes the PR's worker, `ready` tag or not, once per head, to fix the
// listed points. A worker waiting on the owner or on something else
// (`needs-input`, `blocked`) is left alone; no live worker is a flag.
//
// gates.md row: "A PR's Process check says missing at its head".
import { hasStatus } from '../status.ts'
import { botLogins, loginIn } from '../config.ts'
import { GATES } from '../gates.ts'
import type { OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { closedHere, heldBy, isBot, mayWake, prWorker, wakeable } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'process-missing'

/** The bot's latest Process check says missing, at this head. */
export function missingAtHead(pr: OpenPr, bot: string | readonly string[]): boolean {
  const last = [...pr.comments]
    .reverse()
    .find((c) => loginIn(bot, c.author) && c.body.startsWith('**Process check'))
  return (
    !!last &&
    last.body.startsWith('**Process check: missing**') &&
    last.body.includes(pr.headOid.slice(0, 7))
  )
}

export const missingLine = (pr: number, sha: string): string =>
  `Manager here: the Process check on PR #${pr} at ${sha.slice(0, 7)} says missing. Read its latest "Process check: missing" comment, fix every point it lists (the change, or the PR body's Evidence), push, and tag ready again.`

function run(w: World): Action[] {
  const out: Action[] = []
  const bot = botLogins(w.config)
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (pr.isDraft || !isBot(w, pr.author) || hasStatus(w.config, pr, 'status/paused')) continue
      if (!missingAtHead(pr, bot)) continue
      const key = `process-missing:${repo.name}#${pr.number}@${pr.headOid}`
      if (w.wakes.has(key)) continue
      const name = ref(repo.name, pr.number)
      const b = prWorker(w, pr)
      if (!b) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `its Process check says missing at ${pr.headOid.slice(0, 7)} and no box holds it: launch a worker to address it`,
          why: 'Process check missing',
          gate: GATES.processMissing,
        })
        continue
      }
      if (heldBy(b)) continue
      // Its worker is down on a closed Default pool: a new one goes to archil.
      if (closedHere(w, b)) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `its Process check says missing at ${pr.headOid.slice(0, 7)} and its worker discobox:///${b.id} is down on ${w.config.workers.localPool} (workers.localClosed): launch a new worker for it`,
          why: 'Process check missing',
          gate: GATES.processMissing,
        })
        continue
      }
      if (!mayWake(w, b) || !wakeable(b)) continue
      if (b.state === 'running' && b.agent === 'working') continue
      out.push({
        kind: 'wakeBox',
        rule: RULE,
        box: boxRef(b),
        line: missingLine(pr.number, pr.headOid),
        once: key,
        why: `${name}'s Process check says missing at ${pr.headOid.slice(0, 7)}`,
        gate: GATES.processMissing,
      })
    }
  }
  return out
}

export const processMissing: Rule = { name: RULE, gates: [GATES.processMissing], run }
