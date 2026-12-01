// owner-answer: the owner answered an issue that waits on their decision.
// The owner decides `status/needs-decision` issues by commenting on them,
// in GitHub or from their own UI (owner, 2026-12-01: "There was a new
// comment it should have seen the comment and processed it"; docs/labels.md,
// A decision the owner posts on the issue). A comment by the owner newer than
// the issue's status label is their answer: the loop is told, every
// heartbeat, until it moves the issue on (the new status label is newer than
// the comment, so the flag stops by itself).
//
// It only tells: what the answer means (ready, an ADR first, a job to start,
// close) is the loop's to read and act on.
import { GATES } from '../gates.ts'
import { statusSince } from '../github.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'owner-answer'
const LABEL = 'status/needs-decision'

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      if (!i.labels.includes(LABEL)) continue
      const since = statusSince(i)
      const answer = i.comments.filter((c) => c.author === w.config.owner && c.at > since).at(-1)
      if (!answer) continue
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: ref(repo.name, i.number),
        what: `the owner answered at ${answer.at}: read their comment: a decision, act on it and move the issue to the status it implies, saying what happens next; a question or a request, answer or do it`,
        why: 'an owner comment newer than status/needs-decision',
        gate: GATES.ownerAnswer,
      })
    }
  }
  return out
}

export const ownerAnswer: Rule = { name: RULE, gates: [GATES.ownerAnswer], run }
