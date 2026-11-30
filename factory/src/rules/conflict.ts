// conflict: a PR of ours at review (green, out of draft) that conflicts with
// its base: wake its worker to rebase at once, whatever its rank, even with
// every slot full (owner, 2026-11-05: the owner merges in any order).
//
// gates.md rows:
//   "A PR conflicts with its base": wakes its worker to rebase.
//   "An ADR PR is green (a conflict doesn't matter)": an ADR PR isn't
//     rebased until the owner approves it (their latest review is APPROVED),
//     then at once (owner, 2026-11-20).
//
// Not a `status/paused` PR. A box waiting on a question is still woken,
// told its question stays parked (workers, Rebases: PR 1102 sat
// conflicting while its box waited). One rebase per PR per base:
// factory-wakes.json records `conflict:<repo>#<pr>@<head>:<base head>`.
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { boxForPr, isBot, mayWake, wakeable } from '../world.ts'
import { isAdrPr } from './pr-in-review.ts'
import type { Rule } from './rule.ts'

const RULE = 'conflict'

export const rebaseLine = (pr: number, base: string, parked: boolean): string =>
  `PR #${pr} conflicts with ${base}; rebase it (deliver-issue §6).${parked ? " Your question stays parked for the owner; don't act on it." : ''}`

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (
        pr.isDraft ||
        pr.mergeable !== 'CONFLICTING' ||
        pr.ci !== 'SUCCESS' ||
        !isBot(w, pr.author)
      )
        continue
      if (pr.labels.includes('status/paused')) continue
      if (isAdrPr(pr) && pr.reviews[w.config.owner] !== 'APPROVED') continue
      const key = `conflict:${repo.name}#${pr.number}@${pr.headOid}:${repo.baseHead}`
      if (w.wakes.has(key)) continue
      const b = boxForPr(w, pr)
      const name = ref(repo.name, pr.number)
      const gate = GATES.conflict
      if (!b) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `conflicts with ${pr.baseRef} and no box holds it: launch a rebase-pr worker`,
          why: 'a green PR with a conflict',
          gate,
        })
        continue
      }
      if (!mayWake(w, b)) continue
      if (!wakeable(b)) {
        if (b.state === 'running' && b.agent === 'working') continue
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: `discobox:///${b.id}`,
          what: `${name} conflicts but its box can't be typed into (${b.display || b.state}, agent ${b.agent})`,
          why: 'a green PR with a conflict',
          gate,
        })
        continue
      }
      out.push({
        kind: 'wakeBox',
        rule: RULE,
        box: boxRef(b),
        line: rebaseLine(pr.number, pr.baseRef, 'needs-input' in b.tags),
        once: key,
        why: `${name} is green and conflicts with ${pr.baseRef}`,
        gate,
      })
    }
  }
  return out
}

export const conflict: Rule = { name: RULE, gates: [GATES.conflict, GATES.adrPrGreen], run }
