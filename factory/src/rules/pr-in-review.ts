// pr-in-review: status/in-review is true on every open PR in the watched
// repositories (docs/labels.md; github skill, Filing and editing).
//
// gates.md rows:
//   "An implementation PR is green, with no conflict": in review once out of
//     draft, every check green, no conflict, and a Process check for its head.
//   "An ADR PR is green (a conflict doesn't matter)": in review with no
//     Process check, even with a conflict; it isn't rebased until approved.
//
// Label changes re-run CI (the workflows trigger on labeled/unlabeled), so a
// PR whose checks are pending, or whose mergeability GitHub is still
// computing, is left alone: only a draft, a failed check, a conflict or a
// head without a Process check takes the label off. Only open PRs are read,
// so a merged PR is never touched (github skill, Closing).
import { statusesOf } from '../status.ts'
import { botLogins, loginIn } from '../config.ts'
import { GATES } from '../gates.ts'
import type { OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { prTarget } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const LABEL = 'status/in-review'

/**
 * The issue numbers a PR is for: those it closes in its own repository, and
 * a `Part of #N` in its body (an ADR PR says that, never `Closes`).
 */
export function prIssues(pr: Pick<OpenPr, 'repo' | 'body' | 'closes'>): number[] {
  const out = new Set<number>()
  for (const c of pr.closes) if (!c.repo || c.repo === pr.repo) out.add(c.number)
  for (const m of pr.body.matchAll(/Part of #(\d+)\b/gi)) out.add(Number(m[1]))
  return [...out]
}

/**
 * Who may approve a PR for the owner: the owner, a co-owner, and the
 * assignees of the issues it's for, its sponsors (owner, 2026-12-11: "it is
 * the assignee's responsibility to review and approve the ADR. An owner
 * approving it is also a valid approval").
 */
export function approvers(
  pr: Pick<OpenPr, 'repo' | 'body' | 'closes'>,
  issues: { number: number; assignees?: string[] }[],
  ownerLogins: string[],
): string[] {
  const nums = new Set(prIssues(pr))
  const sponsors = issues.filter((i) => nums.has(i.number)).flatMap((i) => i.assignees ?? [])
  return [...new Set([...ownerLogins, ...sponsors])]
}

/**
 * An ADR PR: its files are ADRs, plus any DESIGN.md or REVIEW.md the
 * decision touches, with at least one ADR. The same test pr-check uses to
 * skip it (worker-skills/pr-check). Its files decide, not its issue's
 * `type/adr`: the PR that implements an accepted ADR closes that issue too,
 * and is code (owner, 2026-12-11: the fast track, an ADR and its code in one
 * PR, is gone).
 */
export function isAdrPr(pr: OpenPr): boolean {
  // Its files: ADRs, plus any DESIGN.md or REVIEW.md the decision touches
  // (2026-12-11: vm#321, an ADR that also noted itself in a REVIEW.md, was
  // flagged for a Process check pr-check rightly never posts).
  const adr = (f: string) => /(^|\/)adr\//.test(f)
  return (
    pr.changedFiles > 0 &&
    pr.changedFiles <= 30 &&
    pr.files.some(adr) &&
    pr.files.every((f) => adr(f) || /(^|\/)(DESIGN|REVIEW)\.md$/.test(f))
  )
}

/**
 * The bot's Process check for this head, or, on a community PR, the
 * community-review box's "Merge it" recommendation at this head (owner,
 * 2026-11-25). Only the bot's comments count: anyone can type one.
 */
export function hasProcessCheck(pr: OpenPr, bot: string | readonly string[]): boolean {
  const short = pr.headOid.slice(0, 7)
  return pr.comments.some(
    (c) =>
      loginIn(bot, c.author) &&
      (c.body.startsWith(`**Process check** at \`${short}`) ||
        (c.body.startsWith(`**Community review: recommendation** at \`${short}`) &&
          c.body.includes('**Merge it**'))),
  )
}

export type Want = { want: boolean | 'skip'; why: string; gate: (typeof GATES)[keyof typeof GATES] }

/** A PR in review needs a Merge score of at least this at its head, or an impasse (owner, 2026-12-09). */
export const REVIEW_BAR = 90

/**
 * The bot's Merge scores from pr-review boxes, oldest first: head sha
 * prefix and score. The long-lived merge-score box's older comments, same
 * first line but signed "from the merge-score box", don't count: every PR
 * goes through the pr-review process (owner, 2026-12-09: "backpopulate this
 * process to all PRs ... include those that have a merge score from the old
 * style").
 */
export function mergeScores(
  pr: OpenPr,
  bot: string | readonly string[],
): { sha: string; score: number; at: string }[] {
  const out: { sha: string; score: number; at: string }[] = []
  for (const c of pr.comments) {
    if (!loginIn(bot, c.author) || /from the merge-score box/i.test(c.body)) continue
    const m = /^\s*\*\*Merge score\*\*\s+at\s+`([0-9a-f]+)`:\s*\*\*(\d+)\s*\/\s*100/.exec(c.body)
    if (m) out.push({ sha: m[1]!, score: Number(m[2]), at: c.at })
  }
  return out
}

const atHead = (pr: OpenPr, sha: string) => pr.headOid.startsWith(sha.slice(0, 7))

/** The latest Merge score, when it is for the PR's current head. */
export function scoreAtHead(pr: OpenPr, bot: string | readonly string[]): number | undefined {
  const last = mergeScores(pr, bot).at(-1)
  return last && atHead(pr, last.sha) ? last.score : undefined
}

/**
 * The most reviews a PR gets before it goes to the owner whatever the score
 * (owner, 2026-12-15: "yeah 3 rounds").
 */
export const REVIEW_ROUNDS = 3

/**
 * The review can't be raised further: the worker's Response to merge score
 * for this head says "impasse" (owner, 2026-12-09: "or we get to an impass
 * and can't increase the score"), or the PR has had REVIEW_ROUNDS reviews
 * and the latest is at its head, whatever the scores (owner, 2026-12-15: an
 * ADR PR went 12 rounds below 90, each review finding something new).
 */
export function atImpasse(pr: OpenPr, bot: string | readonly string[]): boolean {
  const short = pr.headOid.slice(0, 7)
  const declared = pr.comments.some(
    (c) =>
      loginIn(bot, c.author) &&
      // Its header names the head: the body of a response to an older
      // score names the head it pushed too (2026-12-15, #2501).
      c.body.startsWith(`**Response to merge score** at \`${short}`) &&
      /\bimpasse\b/i.test(c.body),
  )
  if (declared) return true
  // The rounds count only once the head itself has a score: a push after
  // the last one may have fixed it, and needs its own review (2026-12-12:
  // #2158 sat in review at 359968a on scores from older heads).
  if (scoreAtHead(pr, bot) === undefined) return false
  return mergeScores(pr, bot).length >= REVIEW_ROUNDS
}

/**
 * In review means the owner's to read: ready (§ readyForReview) and its PR
 * review at the head scored REVIEW_BAR or more, or stuck at an impasse
 * (owner, 2026-12-09: "I don't want the in-review to be set until we get to
 * 90 or we get to an impass"). Below that, the worker addresses the review
 * (score-low) and a new review follows (pr-review).
 */
export function wantInReview(
  pr: OpenPr,
  bot: string | readonly string[],
  /** Its status (src/status.ts statusesOf); its labels by default. */
  status: string[] = pr.labels,
): Want {
  const ready = readyForReview(pr, bot)
  if (ready.want !== true) return ready
  // A question to the owner is still open on it (the pr-status rule mirrors
  // its issue's): the owner answers that first, and the PR may change
  // (2026-12-14: ADR #2448 put in review at 92 with its journal question open).
  if (status.some((l) => l === 'status/needs-decision' || l === 'status/needs-input'))
    return { want: false, why: 'a question to the owner is still open on it', gate: ready.gate }
  const score = scoreAtHead(pr, bot)
  if (score !== undefined && score >= REVIEW_BAR)
    return { want: true, why: `${ready.why}; reviewed ${score}/100`, gate: ready.gate }
  // A PR held on purpose (blocked or paused) isn't stuck: its flat scores
  // are the hold, not an impasse (2026-12-12: ADR #2451 held until #2447
  // reached 90 was put in review as one).
  const held = status.some((l) => l === 'status/blocked' || l === 'status/paused')
  if (!held && atImpasse(pr, bot))
    return {
      want: true,
      why: `${ready.why}; review at an impasse (${score ?? '?'}/100)`,
      gate: ready.gate,
    }
  return {
    want: false,
    why:
      score === undefined
        ? 'awaiting its PR review at the head'
        : `reviewed ${score}/100, below ${REVIEW_BAR}`,
    gate: ready.gate,
  }
}

/** Ready for its PR review: out of draft, green, no conflict, and its Process check (an ADR PR needs none). */
export function readyForReview(pr: OpenPr, bot: string | readonly string[]): Want {
  const adr = isAdrPr(pr)
  const gate = adr ? GATES.adrPrGreen : GATES.implPrGreen
  if (pr.isDraft) return { want: false, why: 'a draft', gate }
  if (pr.ci === 'PENDING' || pr.ci === 'EXPECTED' || pr.mergeable === 'UNKNOWN') {
    return { want: 'skip', why: 'checks or mergeability pending', gate }
  }
  if (pr.ci !== 'SUCCESS') return { want: false, why: `checks ${pr.ci.toLowerCase()}`, gate }
  if (adr)
    return { want: true, why: 'a green ADR PR (no Process check needed, a conflict allowed)', gate }
  if (pr.mergeable === 'CONFLICTING') return { want: false, why: 'a merge conflict', gate }
  if (hasProcessCheck(pr, bot)) {
    return {
      want: true,
      why: `green, no conflict, Process check at ${pr.headOid.slice(0, 7)}`,
      gate,
    }
  }
  return { want: false, why: `no Process check for head ${pr.headOid.slice(0, 7)}`, gate }
}

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      const status = statusesOf(w.config, pr)
      const { want, why, gate } = wantInReview(pr, botLogins(w.config), status)
      const has = status.includes(LABEL)
      if (want === true && !has) {
        out.push({
          kind: 'label',
          rule: 'pr-in-review',
          target: prTarget(pr),
          add: [LABEL],
          remove: [],
          why,
          gate,
        })
      } else if (want === false && has) {
        out.push({
          kind: 'label',
          rule: 'pr-in-review',
          target: prTarget(pr),
          add: [],
          remove: [LABEL],
          why,
          gate,
        })
      }
    }
  }
  return out
}

export const prInReview: Rule = {
  name: 'pr-in-review',
  gates: [GATES.implPrGreen, GATES.adrPrGreen],
  run,
}
