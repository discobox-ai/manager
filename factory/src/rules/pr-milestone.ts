// pr-milestone: a PR of ours carries its issue's milestone (github skill;
// owner, 2026-11-07, PR 782). The issue is the one it closes, or, with no
// closing reference, the one its body says it is `Part of`. Checked every
// heartbeat against both, so a milestone the owner moves on the issue
// reaches the PR without anyone remembering to.
//
// Never cleared: an issue with no milestone leaves its PR as it is (the
// owner may have set one on the PR). Issues that disagree are a `check`.
// Not a gates.md row: the github skill's rule.
import { GATES } from '../gates.ts'
import type { Milestone, OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { prTarget, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { isBot, issueOf } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'pr-milestone'

/** The `Part of #N` issue numbers in a PR body (same repository only). */
export const partOf = (body: string): number[] =>
  [...body.matchAll(/\bPart of #(\d+)\b/gi)].map((m) => Number(m[1]))

/** The milestones of the PR's issues in its own repository, by number. */
export function issueMilestones(w: World, p: OpenPr): Map<number, Milestone> {
  const out = new Map<number, Milestone>()
  const own = p.closes.filter((c) => !c.repo || c.repo === p.repo)
  if (own.length > 0) {
    for (const c of own) if (c.milestone) out.set(c.milestone.number, c.milestone)
    return out
  }
  for (const n of partOf(p.body)) {
    const m = issueOf(w, p.repo, n)?.milestone
    if (m) out.set(m.number, m)
  }
  return out
}

export const prMilestone: Rule = {
  name: RULE,
  gates: [GATES.prMilestone],
  run: (w: World): Action[] => {
    const out: Action[] = []
    for (const r of w.repos.values()) {
      for (const p of r.prs) {
        if (!isBot(w, p.author)) continue
        const ms = [...issueMilestones(w, p).values()]
        if (ms.length > 1) {
          out.push({
            kind: 'flag',
            rule: RULE,
            subject: `PR ${ref(p.repo, p.number)}`,
            what: `its issues are in different milestones (${ms.map((m) => m.title).join(', ')}): which one is it?`,
            why: 'left as it is',
            gate: GATES.prMilestone,
          })
          continue
        }
        const m = ms[0]
        if (!m || p.milestone?.number === m.number) continue
        out.push({
          kind: 'setMilestone',
          rule: RULE,
          target: prTarget(p),
          milestone: m,
          why: `its issue is in ${m.title}${p.milestone ? `, the PR in ${p.milestone.title}` : ''}`,
          gate: GATES.prMilestone,
        })
      }
    }
    return out
  },
}
