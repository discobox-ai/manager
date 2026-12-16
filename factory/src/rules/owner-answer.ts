// owner-answer: the owner commented on an issue that waits on them.
// The owner answers `status/needs-decision` and `status/needs-input` issues
// by commenting, in any words, in GitHub or from their own UI (owner,
// 2026-12-01: "how else would I answer something that needs decision or
// input? I'm just going to add a comment ... the comment needs to be read
// and understood"; docs/labels.md, The owner answers by commenting). A
// comment by the owner newer than the issue's status label and than every
// comment by the bot is their answer, not yet acted on: the loop is told,
// every heartbeat, until it acts. Acting leaves a mark the rule reads: a new
// status label, or a bot comment saying what happens next (the answer was
// relayed to a worker that asked a new question, or a report posted under
// the owner's account is put to them as the question it leaves).
//
// It only tells: what the comment means (a decision, an answer for the
// worker's box, a question back) is the loop's to read and act on.
import { hasStatus, statusEventsOf } from '../status.ts'
import { GATES } from '../gates.ts'
import { statusSince } from '../github.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'
import { isBotLogin, owners } from '../config.ts'

const RULE = 'owner-answer'
const LABELS = ['status/needs-decision', 'status/needs-input']

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      const label = LABELS.find((l) => hasStatus(w.config, i, l))
      if (!label) continue
      const bot = i.comments.filter((c) => isBotLogin(w.config, c.author)).at(-1)?.at ?? ''
      const since = [statusSince(i, statusEventsOf(w.config, i)), bot].sort().at(-1) ?? ''
      const answer = i.comments
        .filter((c) => owners(w.config).includes(c.author) && c.at > since)
        .at(-1)
      if (!answer) continue
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: ref(repo.name, i.number),
        what: `the owner commented at ${answer.at} while it is ${label.slice(7)}: read and understand it, whatever its wording, and act on it: a decision, move the issue to the status it implies and say what happens next; an answer to a worker's question, type it into the worker's box and wake it; a question or request, answer or do it; a worker's report posted under the owner's account, comment the question it leaves them`,
        why: `an owner comment newer than ${label}`,
        gate: GATES.ownerAnswer,
      })
    }
  }
  return out
}

export const ownerAnswer: Rule = { name: RULE, gates: [GATES.ownerAnswer], run }
