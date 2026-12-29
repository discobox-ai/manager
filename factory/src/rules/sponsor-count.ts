// sponsor-count: once a day, the number of issues waiting for a sponsor, to
// the owner's channel (owner, 2026-12-11: "just send the number of items
// that are triaged and waiting, not a list"). Work starts only when a person
// sponsors it (src/sponsor.ts), so this keeps what waits visible: open
// status/triaged issues, and status/ready ones no assignee readied and no
// box holds. Posted by the first heartbeat after 16:00 UTC; the day's key
// is recorded only once it's posted.
import { hasStatus, statusSource } from '../status.ts'
import { GATES } from '../gates.ts'
import { botLogins, upstreamOf } from '../config.ts'
import { TRACKING } from '../labels.ts'
import type { Action } from '../plan.ts'
import { unsponsored } from '../sponsor.ts'
import type { World } from '../world.ts'
import { boxesForIssue, holdsIssue } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'sponsor-count'
export const POST_HOUR_UTC = 16

/** How many open issues wait for a sponsor across the watched repositories. */
export function waitingForSponsor(w: World): number {
  const bot = botLogins(w.config)
  let n = 0
  for (const repo of w.repos.values())
    for (const i of repo.issues) {
      if (i.labels.includes(TRACKING)) continue
      if (hasStatus(w.config, i, 'status/triaged')) n++
      else if (
        hasStatus(w.config, i, 'status/ready') &&
        unsponsored(i, bot, statusSource(w.config), !!upstreamOf(w.config, repo.name)) &&
        !boxesForIssue(w, repo.name, i.number).some(holdsIssue)
      )
        n++
    }
  return n
}

function run(w: World): Action[] {
  if (w.config.workers.stopped || w.now.getUTCHours() < POST_HOUR_UTC) return []
  const once = `${RULE}:${w.now.toISOString().slice(0, 10)}`
  if (w.wakes.has(once)) return []
  const n = waitingForSponsor(w)
  return [
    {
      kind: 'notify',
      rule: RULE,
      text: `*Waiting for a sponsor:* ${n} triaged issue${n === 1 ? '' : 's'}. ${statusSource(w.config) === 'project' ? 'An assignee moves one to Ready in the Factory project to start it.' : 'An assignee puts \`status/ready\` on one to start it.'}`,
      once,
      why: 'once a day',
      gate: GATES.sponsorCount,
    },
  ]
}

export const sponsorCount: Rule = { name: RULE, gates: [GATES.sponsorCount], run }
