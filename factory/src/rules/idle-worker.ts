// idle-worker: a worker that sits at its prompt for an hour with no state
// tag has stopped without saying why (owner, 2026-12-02: after the server
// restarts on 12-02 many workers came back at an empty prompt and sat ~11
// hours, unseen, because no event came). It reads the boxes, not the
// event stream, so it fires when the events go quiet.
//
// A flag for the loop: it reads the screen and types the line that fits
// (workers, Waking a box: woke on its own timer, an API error, a login).
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import type { World } from '../world.ts'
import { OWNER_JOBS, WORKER_JOBS, isLive } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'idle-worker'
const AFTER_MS = 60 * 60 * 1000
const STATE_TAGS = ['ready', 'blocked', 'needs-input']

function run(w: World): Action[] {
  const out: Action[] = []
  for (const b of w.boxes) {
    const job = b.tags.job ?? ''
    if (!(WORKER_JOBS as readonly string[]).includes(job)) continue
    if ((OWNER_JOBS as readonly string[]).includes(job)) continue
    if (!isLive(b) || b.state !== 'running') continue
    if (b.agent !== 'idle' && b.agent !== 'done') continue
    if (STATE_TAGS.some((t) => t in b.tags)) continue
    const since = Date.parse(b.since)
    if (Number.isNaN(since) || w.now.getTime() - since < AFTER_MS) continue
    const issue = b.tags.issue ? ` (${b.tags.repo ?? ''}#${b.tags.issue})` : ''
    out.push({
      kind: 'flag',
      rule: RULE,
      subject: `discobox:///${b.id}`,
      what: `${job}${issue} has sat ${b.agent} at its prompt since ${b.since} with no ready, blocked or needs-input tag: read its screen and type the line that fits (workers, Waking a box), or tag it`,
      why: `agent ${b.agent} since ${b.since}, no state tag`,
      gate: GATES.idleWorker,
    })
  }
  return out
}

export const idleWorker: Rule = { name: RULE, gates: [GATES.idleWorker], run }
