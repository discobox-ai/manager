// owner-pr-comment: the owner commented on a bot PR and nothing answered:
// no bot comment and no new commit since, 10 minutes on. The loop's GitHub
// watch should have woken the PR's worker; when that event is lost, nothing
// else did (2026-12-08: the owner's change request on #2231 sat
// unanswered; owner-answer only covers issues). Wakes the PR's worker with
// the comment quoted, once per comment, whatever its tag: the owner
// speaking is the answer to a needs-input or blocked worker too. No worker,
// or one down on a closed Default pool, is a flag to launch one.
//
// On a community PR (not the bot's) it's a flag for the loop instead.
//
// The merge gate posts its verdict under the owner's account (`**Merge
// gate** at …`): such machine comments aren't the owner speaking.
//
// gates.md row: "An event for a sleeping worker's PR or ADR".
import { hasStatus } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Comment, OpenPr } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { closedHere, isBot, mayWake, prWorker, wakeable } from '../world.ts'
import type { Rule } from './rule.ts'
import { botLogins, loginIn, owners } from '../config.ts'

const RULE = 'owner-pr-comment'
const GRACE_MS = 10 * 60 * 1000
/** A machine verdict posted under the owner's account: `**Merge gate** at …`. */
const MACHINE = /^\*\*[^*\n]+\*\* at `/

/** The owner's latest comment on the PR that nothing has answered yet. */
export function unanswered(
  pr: OpenPr,
  owner: string | string[],
  bot: string | readonly string[],
): Comment | undefined {
  const who = Array.isArray(owner) ? owner : [owner]
  const mine = pr.comments.filter(
    (c) => who.includes(c.author) && !MACHINE.test(c.body.trimStart()),
  )
  const last = mine.at(-1)
  if (!last) return undefined
  const at = Date.parse(last.at)
  const answered =
    pr.comments.some((c) => loginIn(bot, c.author) && Date.parse(c.at) > at) ||
    Date.parse(pr.headCommittedAt) > at
  return answered ? undefined : last
}

export const ownerLine = (pr: number, c: Comment): string =>
  `Manager here: ${c.author} (the owner, or the issue's sponsor) commented on PR #${pr} at ${c.at}: "${c.body.replace(/\s+/g, ' ').trim().slice(0, 600)}". Act on it: make the change (drop your ready tag while you work), and reply on the PR saying what you're doing.`

function run(w: World): Action[] {
  const out: Action[] = []
  const bot = botLogins(w.config)
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (hasStatus(w.config, pr, 'status/paused')) continue
      // The issue's sponsors speak for it too: they review and approve its
      // PR (owner, 2026-12-11), so a change they ask for on it is acted on
      // (2026-12-14: a sponsor asked whether a PR comment would reach the box).
      const sponsors = isBot(w, pr.author) ? pr.closes.flatMap((i) => i.assignees ?? []) : []
      const c = unanswered(pr, [...owners(w.config), ...sponsors], bot)
      if (!c || w.now.getTime() - Date.parse(c.at) < GRACE_MS) continue
      const key = `owner-pr-comment:${repo.name}#${pr.number}@${c.at}`
      if (w.wakes.has(key)) continue
      const name = ref(repo.name, pr.number)
      // A community PR: what the owner asks there (take it over, close it,
      // a decision for the reviewer) is the loop's to act on, not a worker's
      // (2026-12-08: vm#263's takeover request sat queued, unstarted).
      if (!isBot(w, pr.author)) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `the owner commented on this community PR at ${c.at} and nothing answered: "${c.body.replace(/\s+/g, ' ').trim().slice(0, 300)}": act on it and reply on the PR`,
          why: 'an owner comment on a community PR',
          gate: GATES.sleepingEvent,
        })
        continue
      }
      const b = prWorker(w, pr)
      if (!b || closedHere(w, b)) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: b
            ? `the owner's comment of ${c.at} is unanswered and its worker discobox:///${b.id} is down on ${w.config.workers.localPool} (workers.localClosed): launch a worker for it`
            : `the owner's comment of ${c.at} is unanswered and no box holds it: launch a worker for it`,
          why: 'an owner comment on a PR',
          gate: GATES.sleepingEvent,
        })
        continue
      }
      if (!mayWake(w, b) || !wakeable(b)) continue
      if (b.state === 'running' && b.agent === 'working') continue
      out.push({
        kind: 'wakeBox',
        rule: RULE,
        box: boxRef(b),
        line: ownerLine(pr.number, c),
        once: key,
        why: `${name}: the owner commented at ${c.at} and nothing answered`,
        gate: GATES.sleepingEvent,
      })
    }
  }
  return out
}

export const ownerPrComment: Rule = { name: RULE, gates: [GATES.sleepingEvent], run }
