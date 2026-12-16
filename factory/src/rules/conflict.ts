// conflict: a PR of ours at review (green, out of draft) that conflicts with
// its base is rebased at once, whatever its rank, even with every slot full
// (owner, 2026-11-05: the owner merges in any order). By the box that made
// the PR, when it's still there (owner, 2026-12-11: "ask the box that
// created the PR if it exists ... as opposed to spinning up a new box just
// for rebase"; this reverses 2026-12-05's fresh rebase-pr worker). A box
// parked on a question is left until the owner answers. Only a
// PR with no live box of its own gets a new rebase-pr worker.
//
// gates.md rows:
//   "A PR conflicts with its base": wakes its worker to rebase.
//   "An ADR PR is green (a conflict doesn't matter)": an ADR PR isn't
//     rebased until the owner approves it (their latest review is APPROVED),
//     then at once (owner, 2026-11-20).
//
// Not a `status/paused` PR. One wake of a rebase worker per PR per base:
// factory-wakes.json records `conflict:<repo>#<pr>@<head>:<base head>`.
import { hasStatus } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import type { OpenPr } from '../github.ts'
import { closedHere, heldBy, isBot, isLive, mayWake, prWorker, wakeable } from '../world.ts'
import { approvers, isAdrPr } from './pr-in-review.ts'
import type { Rule } from './rule.ts'
import { owners } from '../config.ts'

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
      if (hasStatus(w.config, pr, 'status/paused')) continue
      // An ADR PR is rebased once it's approved: by its sponsor, an assignee
      // of its issue, or an owner (owner, 2026-12-11).
      if (
        isAdrPr(pr) &&
        !approvers(pr, repo.issues, owners(w.config)).some((o) => pr.reviews[o] === 'APPROVED')
      )
        continue
      const key = `conflict:${repo.name}#${pr.number}@${pr.headOid}:${repo.baseHead}`
      if (w.wakes.has(key)) continue
      const name = ref(repo.name, pr.number)
      const gate = GATES.conflict
      // The PR's own box (its deliver worker, or a rebase box if that's all
      // it has). One down on a closed Default pool counts as none: a new
      // rebase-pr worker launches on the overflow pool instead.
      const found = prWorker(w, pr) ?? rebaseBox(w, repo.name, pr)
      const b = found && !closedHere(w, found) ? found : undefined
      if (!b) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `conflicts with ${pr.baseRef}, and no box of its own is left: launch a new rebase-pr worker for it`,
          why: 'a green PR with a conflict',
          gate,
        })
        continue
      }
      if (!mayWake(w, b)) continue
      // Parked on a question: its dialog holds the input, so nothing can be
      // typed, and starting it only had the pause rule stop it again every
      // heartbeat (2026-12-11, #2052, #2158, vm#303). It rebases after the
      // owner answers.
      if (heldBy(b) === 'needs-input') continue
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
        line: rebaseLine(pr.number, pr.baseRef, false),
        once: key,
        why: `${name} is green and conflicts with ${pr.baseRef}`,
        gate,
      })
    }
  }
  return out
}

/** The live rebase-pr worker on a PR: tagged with the PR, or with the issue it closes. */
function rebaseBox(w: World, repo: string, pr: OpenPr) {
  const issues = new Set(
    pr.closes.filter((c) => !c.repo || c.repo === repo).map((c) => String(c.number)),
  )
  return w.boxes.find(
    (b) =>
      isLive(b) &&
      b.tags.job === 'rebase' &&
      b.tags.repo === repo &&
      (b.tags.pr === String(pr.number) || (b.tags.issue !== undefined && issues.has(b.tags.issue))),
  )
}

export const conflict: Rule = { name: RULE, gates: [GATES.conflict, GATES.adrPrGreen], run }
