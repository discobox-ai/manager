// ci-approval: `needs-ci-approval` means "a safety read covers this head and
// its run waits on the owner" (docs/labels.md; owner, 2026-12-04: nothing
// took it off vm#264 after its run started, and nothing put it on vm#263 or
// vm#269 when their reads were posted). This rule keeps it true:
//
// - No CI started at the head, and the latest safety read is of the head:
//   the label goes on (whatever the read's verdict: a concern is for the
//   owner to read first, docs/labels.md).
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

const latestRead = (w: World, comments: { author: string; body: string }[]) =>
  comments
    .filter((c) => c.author === w.config.github.forkOwner)
    .map((c) => READ.exec(c.body)?.[1])
    .filter((s): s is string => s !== undefined)
    .at(-1)

const waiting = (ci: string) => ci === 'NONE' || ci === 'EXPECTED'

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      const name = ref(repo.name, pr.number)
      if (!pr.labels.includes(LABEL)) {
        const read = latestRead(w, pr.comments)
        if (waiting(pr.ci) && read && pr.headOid.startsWith(read))
          out.push({
            kind: 'label',
            rule: RULE,
            target: prTarget(pr),
            add: [LABEL],
            remove: [],
            why: `${name}: a safety read of ${pr.headOid.slice(0, 7)} is posted and its CI waits on an owner`,
            gate,
          })
        continue
      }
      if (!waiting(pr.ci)) {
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
      const read = latestRead(w, pr.comments)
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
