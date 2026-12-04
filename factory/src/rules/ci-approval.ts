// ci-approval: `needs-ci-approval` means "a safety read covers this head and
// its run waits on the owner" (docs/labels.md; owner, 2026-12-04: nothing
// took it off vm#264 after its run started). The manager sets it when the
// community-review box posts its read; this rule keeps it true:
//
// - CI has started at the head (a run waiting for approval makes no check,
//   so its rollup reads NONE; anything else means it started): the label
//   comes off.
// - Still waiting, but the latest safety read isn't of the head (the author
//   pushed after it): a check for the loop, to have the box read the head.
//   The dashboard's "approve CI" refuses the head until it's read.
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { prTarget, ref } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'ci-approval'
const LABEL = 'needs-ci-approval'
const gate = GATES.ciApproval
/** The safety read's first line (worker-skills/community-review, §1). */
const READ = /^\*\*Community review: safety read\*\* at `([0-9a-f]{7,40})`/

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (!pr.labels.includes(LABEL)) continue
      const name = ref(repo.name, pr.number)
      if (pr.ci !== 'NONE' && pr.ci !== 'EXPECTED') {
        out.push({
          kind: 'label',
          rule: RULE,
          target: prTarget(pr),
          add: [],
          remove: [LABEL],
          why: `${name}: CI has started at ${pr.headOid.slice(0, 7)} (${pr.ci.toLowerCase()})`,
          gate,
        })
        continue
      }
      const read = pr.comments
        .filter((c) => c.author === w.config.github.forkOwner)
        .map((c) => READ.exec(c.body)?.[1])
        .filter((s): s is string => s !== undefined)
        .at(-1)
      if (read && pr.headOid.startsWith(read)) continue
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: name,
        what: read
          ? `labelled ${LABEL}, but the latest safety read is of ${read.slice(0, 7)} and the head is ${pr.headOid.slice(0, 7)}: have its community-review box read the new commits; the owner approves only a read head`
          : `labelled ${LABEL} with no safety read: have its community-review box post one for ${pr.headOid.slice(0, 7)}`,
        why: 'the head has no safety read',
        gate,
      })
    }
  }
  return out
}

export const ciApproval: Rule = { name: RULE, gates: [gate], run }
