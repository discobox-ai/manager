// owner-answer: the owner commented on an issue that waits on them.
// The owner answers `status/needs-decision` and `status/needs-input` issues
// by commenting, in any words, in GitHub or from their own UI (owner,
// 2026-12-01: "how else would I answer something that needs decision or
// input? I'm just going to add a comment ... the comment needs to be read
// and understood"; docs/labels.md, The owner answers by commenting). A
// comment by the owner newer than the issue's status label is their answer:
// the loop is told, every heartbeat, until it moves the issue on (the new
// status label is newer than the comment, so the flag stops by itself).
//
// It only tells: what the comment means (a decision, an answer for the
// worker's box, a question back) is the loop's to read and act on.
import { GATES } from '../gates.ts'
import { statusSince } from '../github.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'owner-answer'
const LABELS = ['status/needs-decision', 'status/needs-input']

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      const label = LABELS.find((l) => i.labels.includes(l))
      if (!label) continue
      const since = statusSince(i)
      const answer = i.comments.filter((c) => c.author === w.config.owner && c.at > since).at(-1)
      if (!answer) continue
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: ref(repo.name, i.number),
        what: `the owner commented at ${answer.at} while it is ${label.slice(7)}: read and understand it, whatever its wording, and act on it: a decision, move the issue to the status it implies and say what happens next; an answer to a worker's question, type it into the worker's box and wake it; a question or request, answer or do it`,
        why: `an owner comment newer than ${label}`,
        gate: GATES.ownerAnswer,
      })
    }
  }
  return out
}

export const ownerAnswer: Rule = { name: RULE, gates: [GATES.ownerAnswer], run }
