// stuck-drafts: a worker PR that is a draft with every check finished,
// whose box is asleep or idle at its prompt: the worker slept and its wake
// never fired (2026-11-15: four green drafts sat 90 minutes after a server
// restart lost their timers; 2026-11-18: discobox#1360 and #1372 sat green
// for hours in powered-on boxes idle at the prompt). Wakes it with the
// CI-done nudge (workers, Power).
//
// A draft whose box is tagged `blocked` or `needs-input` is never woken: it
// waits on something. When its checks are done and the PR hasn't moved for
// 2 hours, the loop is told to read its screen (2026-11-18: PR 1352 sat 10
// hours tagged `blocked` after its blocker had published).
//
// gates.md row: "An event for a sleeping worker's PR or ADR (review,
// comment, failing check, a rebase it's due)". While workers.paused, only a
// pausedExcept issue's box is woken (the gates guard refuses the rest).
import { hasStatus } from '../status.ts'
import { GATES } from '../gates.ts'
import { blockersOf } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { boxForPr, heldBy, isBot, mayWake, wakeable } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'stuck-drafts'
const HELD_STALE_MS = 2 * 3600 * 1000

export const nudge = (pr: number): string =>
  `Manager here: every check on PR ${pr} has finished. Your wake didn't fire; finish your skill now (fix anything red, evidence in the PR body, mark it ready, tag ready), then stop.`

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const pr of repo.prs) {
      if (!pr.isDraft || !['SUCCESS', 'FAILURE', 'ERROR'].includes(pr.ci)) continue
      // Waiting on an outside party (a community PR's contributor): their
      // push or reply wakes the box, never a CI-done nudge (2026-12-04).
      if (hasStatus(w.config, pr, 'status/waiting-external')) continue
      // Only the bot's own drafts: a contributor's draft can't be marked
      // ready by its community reviewer, who was nudged every heartbeat
      // (2026-12-08, PR #2163).
      if (!isBot(w, pr.author)) continue
      const b = boxForPr(w, pr)
      if (!b) continue
      if (!mayWake(w, b)) continue
      const held = heldBy(b)
      const name = ref(repo.name, pr.number)
      if (held) {
        // needs-input waits on the owner, who the needs-input rule already tells;
        // re-flagging it kept `factory alive` firing until they answered
        // (2026-12-08, PR #2179). Only a stale `blocked` is the loop's to read.
        if (held === 'needs-input') continue
        if (w.now.getTime() - Date.parse(pr.updatedAt) < HELD_STALE_MS) continue
        // A blocked draft whose newest blocking comment names something of
        // this repository still open waits on that, as blocker-done reads an
        // issue (2026-12-11: #2381, blocked on #2393, re-flagged every 2 hours).
        if (held === 'blocked') {
          const open = new Set([
            ...repo.issues.map((i) => i.number),
            ...repo.prs.map((p) => p.number),
          ])
          if (blockersOf(pr.comments, pr.number, repo.name).some((n) => open.has(n))) continue
        }
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: `discobox:///${b.id}`,
          what: `draft ${name}, checks ${pr.ci.toLowerCase()}, held:${held} since ${pr.updatedAt}: read its screen; if what it waits on happened, remove the tag and wake it`,
          why: 'a held draft with no movement for 2 hours',
          gate: GATES.sleepingEvent,
        })
        continue
      }
      if (b.state === 'starting' || (b.state === 'running' && b.agent === 'working')) continue
      if (!wakeable(b)) {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: `discobox:///${b.id}`,
          what: `draft ${name} is done but its box can't be woken (${b.display || b.state}, agent ${b.agent}): relaunch its job or read its screen`,
          why: 'checks finished, box unwakeable',
          gate: GATES.sleepingEvent,
        })
        continue
      }
      out.push({
        kind: 'wakeBox',
        rule: RULE,
        box: boxRef(b),
        line: nudge(pr.number),
        why: `draft ${name}: every check finished (${pr.ci.toLowerCase()}), box ${b.state === 'running' ? `idle (${b.agent})` : b.state}`,
        gate: GATES.sleepingEvent,
      })
    }
  }
  return out
}

export const stuckDrafts: Rule = { name: RULE, gates: [GATES.sleepingEvent], run }
