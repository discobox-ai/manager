// pr-review: a PR ready for review (out of draft, green, no conflict, its
// Process check; a green ADR PR) gets one pr-review box: it reviews the PR,
// posts its Merge score comment with its findings, and powers off. Below 90
// its worker addresses the review (score-low), and the new head, or the
// worker's Response to merge score on the same head, gets a follow-up review
// from the same box, until the score reaches 90 or an impasse; only then is
// the PR labelled status/in-review (owner, 2026-12-08, 2026-12-09: "anything
// below that needs to be addressed by the box, re-reviewed, until we
// eventually get to >=90"). It replaced the long-lived merge-score boxes.
//
// The same box reviews every round (owner, 2026-12-15: "we were supposed to
// continue with the same box for follow up reviews"): a review that is due
// wakes the PR's live pr-review box with a follow-up line. A new box is
// launched only when there is none, or it can't be woken here (an error, or
// down on a closed pool).
//
// A review is due when the latest Merge score isn't for the head, or the
// worker's Response to it came after it; it's under way once a pr-review box
// for the PR is working, or was made after that, or the wake or launch for
// that due time was recorded. A pr-review box is retired when its PR is no
// longer open (merged or closed, even mid-review), or a newer one for the
// same PR has finished (a leftover of one box per review, or of a box that
// couldn't be woken).
//
// gates.md row: "A PR is ready for review".
import { statusesOf } from '../status.ts'
import { botLogins, loginIn } from '../config.ts'
import { GATES } from '../gates.ts'
import type { OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { Box } from '../discobox.ts'
import type { World } from '../world.ts'
import { closedHere, isLive, isUp, mayLaunch, mayWake, wakeable } from '../world.ts'
import { atImpasse, mergeScores, readyForReview } from './pr-in-review.ts'
import type { Rule } from './rule.ts'

const RULE = 'pr-review'
const LABEL = 'status/in-review'
const COMMUNITY = 'community'
export const JOB = 'pr-review'

/**
 * When the PR became due a review, or undefined when it isn't due: ready
 * for review and not yet in review, and either no Merge score for its head
 * (due since the head's commit) or the worker's Response to merge score came
 * after the latest one (due since that Response), short of an impasse.
 */
export function reviewDueSince(
  pr: OpenPr,
  bot: string | readonly string[],
  /** Its status (src/status.ts statusesOf); its status labels by default. */
  status: string[] = pr.labels,
): number | undefined {
  if (status.includes(LABEL)) return undefined
  // An outside contributor's PR is community-review's: a Merge score beside
  // its recommendation gives the author two verdicts and no worker of ours
  // to answer it (2026-12-16: #2537 got 89 after "merge it").
  if (pr.labels.includes(COMMUNITY)) return undefined
  if (readyForReview(pr, bot).want !== true) return undefined
  const last = mergeScores(pr, bot).at(-1)
  const short = pr.headOid.slice(0, 7)
  if (!last || !pr.headOid.startsWith(last.sha.slice(0, 7)))
    return Date.parse(pr.headCommittedAt || pr.updatedAt)
  const answer = pr.comments
    .filter(
      (c) =>
        loginIn(bot, c.author) &&
        c.body.startsWith('**Response to merge score**') &&
        c.body.includes(short) &&
        Date.parse(c.at) > Date.parse(last.at),
    )
    .at(-1)
  if (answer && !atImpasse(pr, bot)) return Date.parse(answer.at)
  return undefined
}

/** The line that wakes a PR's review box for its next round (pr-review, Follow-up review). */
export const followUpLine = (repo: string, n: number, sha: string): string =>
  `Manager here: ${repo}#${n} is due a follow-up review at ${sha.slice(0, 7)}. Review it as pr-review's Follow-up review says: your earlier findings against the new head and the worker's Response, and the diff since the head you last reviewed. Post one Merge score comment, then power off.`

export const launchCommand = (repo: string, n: number): string =>
  `scripts/factory launch pr-review --repo ${repo} --pr ${n} -p "/pr-review ${repo}#${n}" --apply`

function run(w: World): Action[] {
  const out: Action[] = []
  const bot = botLogins(w.config)
  const reviewers = w.boxes.filter((b) => b.tags.job === JOB && isLive(b))
  // A PR a live community-review box holds is that box's, labelled or not
  // (2026-12-16: vm#340 and vm#348 had no community label and got a Merge score).
  const community = new Set(
    w.boxes
      .filter((b) => b.tags.job === 'community' && isLive(b))
      .map((b) => `${b.tags.repo}#${b.tags.pr}`),
  )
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
      if (community.has(`${repo.name}#${pr.number}`)) continue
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
      const t = reviewDueSince(pr, bot, statusesOf(w.config, pr))
      if (t === undefined) continue
      if (newest && isUp(newest) && newest.agent === 'working') continue
      if (mine.some((b) => Date.parse(b.createdAt) >= t)) continue
      const once = `pr-review:${repo.name}#${pr.number}@${t}`
      if (w.wakes.has(once)) continue
      // The same box for every round (owner, 2026-12-15).
      if (newest && wakeable(newest) && !closedHere(w, newest)) {
        if (!mayWake(w, newest)) continue
        out.push({
          kind: 'wakeBox',
          rule: RULE,
          box: boxRef(newest),
          line: followUpLine(repo.name, pr.number, pr.headOid),
          once,
          why: `due a follow-up review since ${new Date(t).toISOString()}`,
          gate: GATES.prInReviewReview,
        })
        continue
      }
      if (!mayLaunch(w, pr.closes[0]?.number ?? 0)) continue
      // Launched by the heartbeat itself, through the launch queue (owner,
      // 2026-12-09), not left as a flag for the loop.
      out.push({
        kind: 'launch',
        rule: RULE,
        job: JOB,
        repo: repo.name,
        issue: pr.closes[0]?.number ?? 0,
        pr: pr.number,
        argv: [
          'pr-review',
          '--repo',
          repo.name,
          '--pr',
          String(pr.number),
          '-p',
          `/pr-review ${repo.name}#${pr.number}`,
        ],
        once,
        why: `ready for review since ${new Date(t).toISOString()}, its head unreviewed`,
        gate: GATES.prInReviewReview,
      })
    }
  }
  return out
}

export const prReview: Rule = { name: RULE, gates: [GATES.prInReviewReview], run }
