// pr-status: a PR shows the waiting status of the issue it's for (owner,
// 2026-12-12: "I'd like the PRs to indicate a status beyond the contents of
// the comments"). When the issue is blocked, waiting on the owner, waiting
// on someone outside or paused, its open bot PR carries the same status
// label; when the issue moves on, the PR's copy comes off. The PR's own
// status/in-review stays the pr-in-review rule's.
//
// gates.md row: "An issue's waiting status changes and it has an open PR".
import { hasStatus, statusesOf } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { prTarget } from '../plan.ts'
import type { World } from '../world.ts'
import { isBot } from '../world.ts'
import { prIssues } from './pr-in-review.ts'
import type { Rule } from './rule.ts'

const RULE = 'pr-status'
const gate = GATES.prStatus

/** The issue statuses a PR mirrors, most telling first. */
export const MIRRORED = [
  'status/blocked',
  'status/needs-decision',
  'status/needs-input',
  'status/waiting-external',
  'status/paused',
] as const

/** At most this many PRs relabelled a run: the first run syncs a backlog. */
export const BATCH = 15

function run(w: World): Action[] {
  const out: Action[] = []
  const mirrored: readonly string[] = MIRRORED
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (out.length >= BATCH) return out
      if (!isBot(w, pr.author)) continue
      const nums = new Set(prIssues({ ...pr, repo: repo.name }))
      const issues = repo.issues.filter((i) => nums.has(i.number))
      // The first issue's waiting status, in MIRRORED's order.
      const want = MIRRORED.find((s) => issues.some((i) => hasStatus(w.config, i, s)))
      const has = statusesOf(w.config, pr).filter((l) => mirrored.includes(l))
      const add = want && !has.includes(want) ? [want] : []
      // A PR paused on its own is paused on purpose (its comment says why):
      // only a copy of its issue's status comes off (2026-12-12, #2280).
      const remove = has.filter((l) => l !== want && l !== 'status/paused')
      if (add.length === 0 && remove.length === 0) continue
      out.push({
        kind: 'label',
        rule: RULE,
        target: prTarget(pr),
        add,
        remove,
        why: want
          ? `its issue is ${want.replace('status/', '')}`
          : "its issue isn't waiting any more",
        gate,
      })
    }
  }
  return out
}

export const prStatus: Rule = { name: RULE, gates: [gate], run }
