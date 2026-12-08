// pr-review: every time an open PR is labelled status/in-review (first time
// or again, after a push and a new Process check), one pr-review box reads
// it, posts its review as a "Merge score" comment and powers off; the owner
// can open the box and run tuicr on the drafts it left (owner, 2026-12-08:
// "launch one box per PR run that skill, have the skill post the results
// to the PR, and then shutdown ... run this once for every PR that gets
// labeled with in-review, or relabed with in-review"). It replaces the
// long-lived merge-score boxes.
//
// The heartbeat launches nothing, so a labelling with no review is a flag
// carrying the launch command, for the loop. A labelling is done once the
// bot's Merge score comment comes after it, or a pr-review box for the PR
// was made after it. A pr-review box is retired when its PR is no longer
// open (merged or closed, even mid-review) or a newer one for the same PR
// has finished.
//
// gates.md row: "A PR is labelled status/in-review".
import { GATES } from '../gates.ts'
import type { OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { Box } from '../discobox.ts'
import type { World } from '../world.ts'
import { isLive, isUp } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'pr-review'
const LABEL = 'status/in-review'
export const JOB = 'pr-review'

/** When the PR was last labelled in review, if the label events say. */
export function labelledAt(pr: OpenPr): number | undefined {
  const at = pr.labelEvents.filter((e) => e.label === LABEL).map((e) => Date.parse(e.at))
  return at.length ? Math.max(...at) : undefined
}

/** The bot's Merge score comment posted at or after t. */
const scoredSince = (pr: OpenPr, bot: string, t: number): boolean =>
  pr.comments.some(
    (c) => c.author === bot && /^\s*\*\*Merge score\*\*/.test(c.body) && Date.parse(c.at) >= t,
  )

export const launchCommand = (repo: string, n: number): string =>
  `scripts/factory launch pr-review --repo ${repo} --pr ${n} -p "/pr-review ${repo}#${n}" --apply`

function run(w: World): Action[] {
  const out: Action[] = []
  const bot = w.config.github.forkOwner
  const reviewers = w.boxes.filter((b) => b.tags.job === JOB && isLive(b))
  const forPr = (repo: string, n: number): Box[] =>
    reviewers
      .filter((b) => b.tags.repo === repo && b.tags.pr === String(n))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))

  for (const repo of w.repos.values()) {
    const open = new Set(repo.prs.map((p) => p.number))
    // Boxes whose PR merged or closed: retire, even mid-review.
    for (const b of reviewers) {
      if (b.tags.repo !== repo.name || open.has(Number(b.tags.pr))) continue
      out.push({
        kind: 'retireBox',
        rule: RULE,
        box: boxRef(b),
        why: `${ref(repo.name, Number(b.tags.pr))} is no longer open`,
        gate: GATES.prInReviewReview,
      })
    }
    for (const pr of repo.prs) {
      const mine = forPr(repo.name, pr.number)
      // An older review box, once a newer one is done (asleep or idle): retire it.
      const newest = mine.at(-1)
      if (newest && !(isUp(newest) && newest.agent === 'working'))
        for (const b of mine.slice(0, -1))
          out.push({
            kind: 'retireBox',
            rule: RULE,
            box: boxRef(b),
            why: `a newer review of ${ref(repo.name, pr.number)} is done (discobox:///${newest.id})`,
            gate: GATES.prInReviewReview,
          })
      if (!pr.labels.includes(LABEL)) continue
      const t = labelledAt(pr)
      if (t === undefined) continue
      if (scoredSince(pr, bot, t)) continue
      if (mine.some((b) => Date.parse(b.createdAt) >= t)) continue
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: ref(repo.name, pr.number),
        what: `labelled ${LABEL} at ${new Date(t).toISOString()} with no review since: launch one (\`${launchCommand(repo.name, pr.number)}\`)`,
        why: 'a PR in review',
        gate: GATES.prInReviewReview,
      })
    }
  }
  return out
}

export const prReview: Rule = { name: RULE, gates: [GATES.prInReviewReview], run }
