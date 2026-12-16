// process-unchecked: a bot PR ready for its Process check (out of draft,
// every check green, no conflict, not an ADR PR) with no Process check of
// any kind for its head 2 hours after that head was committed. Its
// repository's pr-check box missed it (lost events), or the repository has
// none (2026-12-08: 5 discobox PRs missed, and 11 PRs in repositories with
// no pr-check box). Flags it for the loop: rescan, or launch the box.
//
// gates.md row: "A ready PR has had no Process check for its head for 2 hours".
import { hasStatus } from '../status.ts'
import { botLogins, loginIn } from '../config.ts'
import { GATES } from '../gates.ts'
import type { OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import { isBot } from '../world.ts'
import { isAdrPr } from './pr-in-review.ts'
import type { Rule } from './rule.ts'

const RULE = 'process-unchecked'
const AFTER_MS = 2 * 3600 * 1000

/** Any bot Process check (passed or missing) names this head. */
export function checkedAtHead(pr: OpenPr, bot: string | readonly string[]): boolean {
  const short = pr.headOid.slice(0, 7)
  return pr.comments.some(
    (c) => loginIn(bot, c.author) && c.body.startsWith('**Process check') && c.body.includes(short),
  )
}

function run(w: World): Action[] {
  const out: Action[] = []
  const bot = botLogins(w.config)
  for (const repo of w.repos.values()) {
    const checker = w.boxes.some(
      (b) => b.tags.job === 'pr-check' && b.tags.repo === repo.name && b.state !== '',
    )
    for (const pr of repo.prs) {
      if (pr.isDraft || !isBot(w, pr.author) || hasStatus(w.config, pr, 'status/paused')) continue
      if (pr.ci !== 'SUCCESS' || pr.mergeable !== 'MERGEABLE' || isAdrPr(pr)) continue
      if (checkedAtHead(pr, bot)) continue
      const since = Date.parse(pr.headCommittedAt || pr.updatedAt)
      if (!(w.now.getTime() - since >= AFTER_MS)) continue
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: ref(repo.name, pr.number),
        what: checker
          ? `green and ready with no Process check for ${pr.headOid.slice(0, 7)} after 2 hours: have ${repo.name}'s pr-check box rescan`
          : `green and ready with no Process check for ${pr.headOid.slice(0, 7)}, and ${repo.name} has no pr-check box: launch one (workers, long-lived.md)`,
        why: 'no Process check',
        gate: GATES.processUnchecked,
      })
    }
  }
  return out
}

export const processUnchecked: Rule = { name: RULE, gates: [GATES.processUnchecked], run }
