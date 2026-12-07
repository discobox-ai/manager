// design-approved: the owner added `design-approved` to a fast-track PR (it
// closes an `adr-fast-track` issue) while its worker sleeps: wake it to mark
// the ADR Accepted (deliver-issue, Fast track, step 4) and rebase if needed.
//
// The owner's approval of a fast-track PR approves its design too (owner,
// 2026-12-07: "If I approve the PR i treat that as approving both the design
// and implementation"): an owner APPROVED review on a fast-track PR without
// the label gets the label here, and the wake follows on the next run.
//
// gates.md rows: "A fast-track PR (it closes an `adr-fast-track` issue) is
// green" and "The owner adds `design-approved` to a fast-track PR".
//
// Already woken? Two markers, GitHub's first:
//   1. The PR's head commit is newer than the label: the worker pushed after
//      the approval (its Accepted commit, or a rebase), so it knows.
//   2. factory-wakes.json in ~/.local/state/discobox-manager/ records this
//      wake, keyed by the PR and the label's time, so a heartbeat before the
//      worker pushes doesn't wake it again. Re-adding the label is a new key.
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { boxRef, prTarget, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { boxForPr, mayWake, wakeable } from '../world.ts'
import { isFastTrack } from './pr-in-review.ts'
import type { Rule } from './rule.ts'

const RULE = 'design-approved'
const LABEL = 'design-approved'

export const approvedLine = (pr: number): string =>
  `PR #${pr} has design-approved: mark the ADR Accepted as its own commit (deliver-issue, Fast track, step 4), rebase if it conflicts, and carry on to green.`

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (!isFastTrack(pr)) continue
      if (!pr.labels.includes(LABEL)) {
        if (pr.reviews[w.config.owner] === 'APPROVED')
          out.push({
            kind: 'label',
            rule: RULE,
            target: prTarget(pr),
            add: [LABEL],
            remove: [],
            why: `${ref(repo.name, pr.number)}: the owner approved it, which approves its design too`,
            gate: GATES.designApproved,
          })
        continue
      }
      const at = pr.labelEvents
        .filter((e) => e.label === LABEL)
        .map((e) => e.at)
        .sort()
        .at(-1)
      if (!at || (pr.headCommittedAt && pr.headCommittedAt > at)) continue
      const key = `design-approved:${repo.name}#${pr.number}@${at}`
      if (w.wakes.has(key)) continue
      const b = boxForPr(w, pr)
      const name = ref(repo.name, pr.number)
      if (!b) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: 'design-approved, but no box holds it: launch a deliver-issue worker to mark the ADR Accepted',
          why: `labelled ${at}`,
          gate: GATES.designApproved,
        })
        continue
      }
      if (!mayWake(w, b) || !wakeable(b) || 'needs-input' in b.tags) continue
      out.push({
        kind: 'wakeBox',
        rule: RULE,
        box: boxRef(b),
        line: approvedLine(pr.number),
        once: key,
        why: `${name} got design-approved at ${at}, after its head`,
        gate: GATES.designApproved,
      })
    }
  }
  return out
}

export const designApproved: Rule = {
  name: RULE,
  gates: [GATES.designApproved, GATES.fastTrackGreen],
  run,
}
