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
// A bot comment alone no longer closes it for good (co-owner, 2026-12-23:
// "some issues and PRs stay in the blocked or needs input after they are
// unblocked or the input is provided"; #2671 sat at Needs decision for 16
// hours after a bot notice answered the owner's split). When the owner's
// answer is older than an hour and the Status still hasn't moved since it,
// the loop is told again: move the Status (back to it, if the worker asked
// something new, so the new wait starts after the answer).
//
// It only tells: what the comment means (a decision, an answer for the
// worker's box, a question back) is the loop's to read and act on.
import { hasStatus, statusEventsOf } from '../status.ts'
import { GATES } from '../gates.ts'
import { statusSince } from '../github.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import { boxesForIssue, isLive } from '../world.ts'
import type { Rule } from './rule.ts'
import { isBotLogin, owners } from '../config.ts'

const RULE = 'owner-answer'
const LABELS = ['status/needs-decision', 'status/needs-input']
/** How long an answered wait may keep its Status before the loop is told again. */
const STALE_MS = 60 * 60 * 1000

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      const label = LABELS.find((l) => hasStatus(w.config, i, l))
      if (!label) continue
      const bot = i.comments.filter((c) => isBotLogin(w.config, c.author)).at(-1)?.at ?? ''
      const statusAt = statusSince(i, statusEventsOf(w.config, i))
      const since = [statusAt, bot].sort().at(-1) ?? ''
      const answer = i.comments
        .filter((c) => owners(w.config).includes(c.author) && c.at > since)
        .at(-1)
      if (!answer) {
        // Answered and replied to, but the Status never moved.
        const stale = i.comments
          .filter((c) => owners(w.config).includes(c.author) && c.at > statusAt && c.at < bot)
          .at(-1)
        // A worker asked something new since: its box is tagged needs-input.
        const asking = boxesForIssue(w, repo.name, i.number).some(
          (b) => isLive(b) && 'needs-input' in b.tags,
        )
        if (stale && !asking && w.now.getTime() - Date.parse(stale.at) > STALE_MS)
          out.push({
            kind: 'flag',
            rule: RULE,
            subject: ref(repo.name, i.number),
            what: `the owner answered at ${stale.at} and the bot replied, but it is still ${label.slice(7)}: move its Status to what the answer implies (In progress, Blocked, Triaged, or closed); if it really still waits on the owner (their comment wasn't an answer), set it again with scripts/factory item-status ${repo.name}#${i.number} "${label === LABELS[0] ? 'Needs decision' : 'Needs input'}" --restamp --apply`,
            why: `an owner answer older than an hour with ${label} unchanged since`,
            gate: GATES.ownerAnswer,
          })
        continue
      }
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
