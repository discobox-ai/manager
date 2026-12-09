// score-low: a bot PR whose latest Merge score, at its current head, is
// below 80: its worker addresses the review (owner, 2026-12-09: "if the
// merge score is below 80 we ask the implementing box to address the
// comments from the merge score review"). Wakes the PR's worker once per
// head, whatever its ready tag says; a worker waiting on the owner or on
// something else (needs-input, blocked) is left alone. A worker that already
// posted its "Response to merge score" for that head has answered. No live
// worker, or one down on a closed Default pool, is a flag to launch one.
//
// gates.md row: "A PR's Merge score is below 80".
import { GATES } from '../gates.ts'
import type { OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { closedHere, heldBy, isBot, mayWake, prWorker, wakeable } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'score-low'
export const THRESHOLD = 80

/** The bot's latest Merge score, when it is for this head: its score. */
export function scoreAtHead(pr: OpenPr, bot: string): number | undefined {
  const last = [...pr.comments]
    .reverse()
    .find((c) => c.author === bot && /^\s*\*\*Merge score\*\*/.test(c.body))
  if (!last) return undefined
  const m = /^\s*\*\*Merge score\*\*\s+at\s+`([0-9a-f]+)`:\s*\*\*(\d+)\s*\/\s*100/.exec(last.body)
  if (!m || !pr.headOid.startsWith(m[1]!.slice(0, 7))) return undefined
  return Number(m[2])
}

const answered = (pr: OpenPr, bot: string): boolean =>
  pr.comments.some(
    (c) =>
      c.author === bot &&
      c.body.startsWith('**Response to merge score**') &&
      c.body.includes(pr.headOid.slice(0, 7)),
  )

export const scoreLine = (pr: number, score: number, sha: string): string =>
  `Manager here: PR #${pr}'s review scored ${score}/100 at ${sha.slice(0, 7)} (below 80). Address it as deliver-issue §6 says for a Merge score: fix what's right, answer what isn't, post your "Response to merge score", push, and tag ready again.`

function run(w: World): Action[] {
  const out: Action[] = []
  const bot = w.config.github.forkOwner
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (pr.isDraft || !isBot(w, pr.author) || pr.labels.includes('status/paused')) continue
      const score = scoreAtHead(pr, bot)
      if (score === undefined || score >= THRESHOLD || answered(pr, bot)) continue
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
          why: 'a Merge score below 80',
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
