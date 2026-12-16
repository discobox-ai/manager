// liveness: every in-progress issue's worker is either working, or says why
// it isn't (a ready, blocked, needs-input or held tag, or its open PR).
// One stopped, suspended, or idle at its prompt for an hour, with none of
// those, has stalled (a server restart, an idle timeout, a wake that never
// fired), and this rule wakes it itself, so it doesn't wait for the loop to
// notice (owner, 2026-12-02: 57 workers sat stopped mid-job ~11 hours while
// the loop's events were quiet; "yes" to the rule acting).
//
// - At most one wake per box per hour; after 3 in 6 hours it is flagged for
//   the loop to read its screen instead.
// - Starting a stopped box takes a slot: within workers.max, and a box on
//   this host's pool only within workers.localMax and while the host has
//   room (disk.minFreeGiB, disk.maxLoad; none when the host wasn't read).
//   The rest wait for the next heartbeat, counted in one flag.
// - A box in error can't be woken: flagged.
import { hasStatus } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { OWNER_JOBS, WORKER_JOBS, capacity, isLive, issueOf, mayWake } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'liveness'
const HOUR = 3600 * 1000
const IDLE_MS = HOUR
const WINDOW_HOURS = 6
const MAX_WAKES = 3
const SAYS_WHY = ['ready', 'blocked', 'needs-input', 'held']
const gate = GATES.liveness

export const carryOn =
  'Manager here: your box stopped or sat idle mid-job with no state tag (a restart or an idle timeout). Read your issue and PR state and carry on where you were. If you are waiting on something, set your state tag (worker skill, Power) and stop.'

const hourKey = (id: string, t: number) => `${RULE}:${id}:${new Date(t).toISOString().slice(0, 13)}`

function run(w: World): Action[] {
  const out: Action[] = []
  const flag = (subject: string, what: string, why: string) =>
    out.push({ kind: 'flag', rule: RULE, subject, what, why, gate })
  const { workers: wc, disk } = w.config
  const cap = capacity(w.boxes, w.config)
  let slots = wc.max - cap.workers
  let localSlots = wc.localMax - cap.local
  const room =
    w.host !== undefined && w.host.freeGiB >= disk.minFreeGiB && w.host.load1 <= disk.maxLoad
  let waiting = 0
  const now = w.now.getTime()
  for (const b of w.boxes) {
    const t = b.tags
    const job = t.job ?? ''
    if (!(WORKER_JOBS as readonly string[]).includes(job)) continue
    if ((OWNER_JOBS as readonly string[]).includes(job)) continue
    if (!isLive(b) || SAYS_WHY.some((k) => k in t) || w.parked.has(b.id) || !mayWake(w, b)) continue
    const repo = w.repos.get(t.repo ?? '')
    const n = Number(t.issue)
    if (!repo || !n) continue
    const issue = issueOf(w, repo.name, n)
    // A closed issue's box is the finished rule's; another status says the work isn't on.
    if (!issue || !hasStatus(w.config, issue, 'status/in-progress')) continue
    // A box whose PR is open has handed its work over: the PR rules wake it.
    if (t.pr !== undefined && repo.prs.some((p) => String(p.number) === t.pr)) continue
    const asleep = b.state === 'stopped' || b.state === 'suspended'
    const idle =
      b.state === 'running' &&
      (b.agent === 'idle' || b.agent === 'done') &&
      now - Date.parse(b.since) >= IDLE_MS
    if (!asleep && !idle) continue
    const subject = `discobox:///${b.id}`
    const name = ref(repo.name, n)
    if (b.display === 'error') {
      flag(
        subject,
        `${job} ${name} is in error mid-job: relaunch its job or retire it`,
        'a failed box',
      )
      continue
    }
    const keys = Array.from({ length: WINDOW_HOURS }, (_, h) => hourKey(b.id, now - h * HOUR))
    if (w.wakes.has(keys[0]!)) continue
    if (keys.filter((k) => w.wakes.has(k)).length >= MAX_WAKES) {
      flag(
        subject,
        `${job} ${name} was woken ${MAX_WAKES} times in ${WINDOW_HOURS} hours and is still stalled (${b.state}${idle ? `, ${b.agent} since ${b.since}` : ''}): read its screen`,
        'woken without progress',
      )
      continue
    }
    if (asleep) {
      const local = (b.pool || wc.localPool) === wc.localPool
      if (slots <= 0 || (local && (!room || localSlots <= 0))) {
        waiting++
        continue
      }
      slots--
      if (local) localSlots--
    }
    out.push({
      kind: 'wakeBox',
      rule: RULE,
      box: boxRef(b),
      line: carryOn,
      once: keys[0],
      running: !asleep,
      why: `${job} ${name} in progress, ${asleep ? b.state : `${b.agent} since ${b.since}`}, no state tag`,
      gate,
    })
  }
  if (waiting > 0)
    flag(
      'liveness',
      `${waiting} stalled worker(s) wait for a slot or for this host's room; the next heartbeats start them`,
      'workers.max, workers.localMax or the host',
    )
  return out
}

export const liveness: Rule = { name: RULE, gates: [gate], run }
