// owner-attention: an issue or PR is assigned to the owner exactly when it
// needs them (owner, 2026-11-30: "things assigned to me are things I need to
// look at ... anything that needs input or review should be assigned to
// me. So both issues and PRs"). `state:open assignee:<owner>` is their
// to-do list. It follows the labels that already say so:
//
//   status/in-review       a PR to review and merge (or design-review, for a
//                          fast-track PR without design-approved)
//   status/needs-input     a worker's question, answered in its box
//   status/needs-decision  a decision the issue states
//   needs-ci-approval      a community PR's workflow run to approve
//
// and takes the owner off when none applies any more (merged, answered,
// decided). Only the owner is ever assigned or unassigned; anyone else
// assigned stays. Assignment changes start no CI run (no watched workflow
// triggers on `assigned`), unlike labels. Only open PRs are read, so a
// merged PR is never touched.
import { GATES } from '../gates.ts'
import type { Action, LabelTarget } from '../plan.ts'
import { prTarget } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'owner-attention'

/** The labels that mean the owner has something to do. */
export const ATTENTION = [
  'status/in-review',
  'status/needs-input',
  'status/needs-decision',
  'needs-ci-approval',
] as const

export const needsOwner = (labels: string[]): string | undefined =>
  ATTENTION.find((l) => labels.includes(l))

export const ownerAttention: Rule = {
  name: RULE,
  gates: [GATES.ownerAttention],
  late: true,
  run: (w: World): Action[] => {
    const owner = w.config.owner
    if (!owner) return []
    const out: Action[] = []
    const step = (target: LabelTarget, labels: string[], assignees: string[]) => {
      const why = needsOwner(labels)
      const has = assignees.includes(owner)
      if (!!why === has) return
      out.push({
        kind: 'assign',
        rule: RULE,
        target,
        login: owner,
        on: !!why,
        why: why ? `it is ${why}` : 'nothing on it waits on the owner',
        gate: GATES.ownerAttention,
      })
    }
    for (const r of w.repos.values()) {
      for (const p of r.prs) step(prTarget(p), p.labels, p.assignees)
      for (const i of r.issues)
        step({ type: 'issue', repo: i.repo, number: i.number }, i.labels, i.assignees ?? [])
    }
    return out
  },
}
