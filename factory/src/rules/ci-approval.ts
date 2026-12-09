// ci-approval: takes the retired `needs-ci-approval` label off open PRs.
// Nobody approves a community PR's workflow runs any more, and its CI plays
// no part in its review (owner, 2026-12-09: "we don't care if actions pass
// or not ... we can remove CI approval in general"); the community-review
// box's safety read of each head is what decides. The rule keeps its name
// so the `pr-labels` monitor's `--only` list still runs; drop it from that
// list and here once no open PR carries the label.
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { prTarget } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'ci-approval'
export const RETIRED_LABEL = 'needs-ci-approval'
const gate = GATES.ciApproval

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values())
    for (const pr of repo.prs)
      if (pr.labels.includes(RETIRED_LABEL))
        out.push({
          kind: 'label',
          rule: RULE,
          target: prTarget(pr),
          add: [],
          remove: [RETIRED_LABEL],
          why: 'CI approval is retired: a community PR is decided by its safety read',
          gate,
        })
  return out
}

export const ciApproval: Rule = { name: RULE, gates: [gate], run }
