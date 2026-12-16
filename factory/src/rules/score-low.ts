// score-low: a bot PR whose latest Merge score, at its current head, is
// below REVIEW_BAR (90): its worker addresses the review, and a new review
// follows, until it reaches 90 or an impasse (owner, 2026-12-09: "set the
// merge threshold to 90 and anything below that needs to be addressed by
// the box, re-reviewed, until we eventually get to >=90"). Wakes the PR's worker once per
// head, whatever its ready tag says; a worker waiting on the owner or on
// something else (needs-input, blocked) is left alone. A worker that already
// posted its "Response to merge score" for that head has answered. No live
// worker, or one down on a closed Default pool, is a flag to launch one.
//
// gates.md row: "A PR's Merge score is below 90".
import { statusesOf } from '../status.ts'
import { botLogins, loginIn } from '../config.ts'
import { GATES } from '../gates.ts'
import type { OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { closedHere, heldBy, isBot, mayWake, prWorker, wakeable } from '../world.ts'
import { REVIEW_BAR, atImpasse, mergeScores, scoreAtHead } from './pr-in-review.ts'
import type { Rule } from './rule.ts'

const RULE = 'score-low'
export const THRESHOLD = REVIEW_BAR

/**
 * The worker answered the score at the head: a Response naming the head,
 * posted after that score. A Response to the previous score names the head
 * it pushed too, before this score existed, and must not count
 * (2026-12-15: #2501's box sat idle on a 79 for 40 minutes).
 */
const answered = (pr: OpenPr, bot: string | readonly string[]): boolean => {
  const head = pr.headOid.slice(0, 7)
  const scoredAt = mergeScores(pr, bot)
    .filter((m) => pr.headOid.startsWith(m.sha.slice(0, 7)))
    .map((m) => m.at)
    .at(-1)
  return pr.comments.some(
    (c) =>
      loginIn(bot, c.author) &&
      c.body.startsWith('**Response to merge score**') &&
      c.body.includes(head) &&
      (!scoredAt || c.at > scoredAt),
  )
}

export const scoreLine = (pr: number, score: number, sha: string): string =>
  `Manager here: PR #${pr}'s review scored ${score}/100 at ${sha.slice(0, 7)} (below 90). Address it as deliver-issue §6 says for a Merge score: fix what's right, answer what isn't, post your "Response to merge score", push, and tag ready again.`

function run(w: World): Action[] {
  const out: Action[] = []
  const bot = botLogins(w.config)
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      // Paused, or waiting on the owner (the pr-status rule mirrors the
      // issue's needs-decision/needs-input here): the worker can't act on
      // the score until the owner answers (2026-12-14: #2474 flagged every
      // heartbeat while its box waited on three decisions).
      const waiting = ['status/paused', 'status/needs-decision', 'status/needs-input']
      if (
        pr.isDraft ||
        !isBot(w, pr.author) ||
        statusesOf(w.config, pr).some((l) => waiting.includes(l))
      )
        continue
      const score = scoreAtHead(pr, bot)
      if (score === undefined || score >= THRESHOLD || answered(pr, bot) || atImpasse(pr, bot))
        continue
      const key = `score-low:${repo.name}#${pr.number}@${pr.headOid}`
      if (w.wakes.has(key)) continue
      const name = ref(repo.name, pr.number)
      const b = prWorker(w, pr)
      if (!b || closedHere(w, b)) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `its review scored ${score}/100 at ${pr.headOid.slice(0, 7)} and no worker can be woken: launch one to address it`,
          why: 'a Merge score below 90',
          gate: GATES.scoreLow,
        })
        continue
      }
      if (heldBy(b) || !mayWake(w, b) || !wakeable(b)) continue
      if (b.state === 'running' && b.agent === 'working') continue
      out.push({
        kind: 'wakeBox',
        rule: RULE,
        box: boxRef(b),
        line: scoreLine(pr.number, score, pr.headOid),
        once: key,
        why: `${name}'s review scored ${score}/100 at ${pr.headOid.slice(0, 7)}`,
        gate: GATES.scoreLow,
      })
    }
  }
  return out
}

export const scoreLow: Rule = { name: RULE, gates: [GATES.scoreLow], run }
