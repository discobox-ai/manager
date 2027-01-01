// stale-in-progress: GitHub's issue state against the boxes working on it
// (owner, 2026-11-23: "Do we have any way to sync up issues state with
// running boxes?"). Every line is for the loop to act on (workers,
// Reconcile); none is acted on here, because each needs a judgement or a
// launch.
//
// The untriaged and ready-idle lines are a safety net behind ready-launch,
// which queues the same launch in the same run: acting on them at once
// started a second worker (2026-12-31: #3006, #3023, #3109). They say to
// act only when the line comes back a heartbeat later.
//
// gates.md rows:
//   "An issue is `In progress` but no box of yours holds it" (orphan).
//   "New issue, Status `New`, in a migrated repository" (untriaged).
//   "`Ready` and a free slot" (ready-idle).
//   "An event for a sleeping worker's PR or ADR" (unanswered).
// A worker asleep mid-job is the liveness rule's: it wakes it.
//
// A live box is one not archived. Only boxes tagged with a repo, an issue
// and a job count. Closed issues' boxes are the finished rule's.
import { statusesOf, statusSource, statusWord } from '../status.ts'
import { TRACKING } from '../labels.ts'
import { botLogins, upstreamOf } from '../config.ts'
import { unsponsored } from '../sponsor.ts'
import { GATES } from '../gates.ts'
import type { Box } from '../discobox.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import { holdsIssue, isBot, isLive } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'stale-in-progress'

function run(w: World): Action[] {
  const out: Action[] = []
  const flag = (subject: string, what: string, why: string, gate: Action['gate']) =>
    out.push({ kind: 'flag', rule: RULE, subject, what, why, gate })
  const byIssue = new Map<string, Box[]>()
  for (const b of w.boxes) {
    const { repo, issue, job } = b.tags
    if (!repo || !issue || !job) continue
    const k = `${repo}#${issue}`
    byIssue.set(k, [...(byIssue.get(k) ?? []), b])
  }
  for (const repo of w.repos.values()) {
    const openPrs = new Set(repo.prs.map((p) => String(p.number)))
    for (const i of [...repo.issues].sort((a, b) => b.number - a.number)) {
      const name = ref(repo.name, i.number)
      const status = statusesOf(w.config, i)
      const all = byIssue.get(`${repo.name}#${i.number}`) ?? []
      const live = all.filter(holdsIssue)
      // A tracking issue (a release status issue, an epic) gets no worker.
      const tracking = i.labels.includes(TRACKING)
      // A verdict waiting to be applied is the triage-verdict rule's.
      if (status.length === 0 && live.length === 0 && !tracking && !i.verdict) {
        flag(
          name,
          `untriaged, no box (${i.title}): ready-launch queues its triage in this same run, so don't launch it too. Still here next heartbeat: the launch failed; read launch-runner.log, check discobox ls, then launch it by hand`,
          'no status label',
          GATES.newIssue,
        )
      } else if (
        status.includes('status/ready') &&
        live.length === 0 &&
        !tracking &&
        // Unsponsored, it waits for a person, not a slot (owner, 2026-12-11).
        !unsponsored(
          i,
          botLogins(w.config),
          statusSource(w.config),
          !!upstreamOf(w.config, repo.name),
        )
      ) {
        flag(
          name,
          `ready, no box (${i.title}): ready-launch queues its worker in this same run, so don't launch it too. Still here next heartbeat: the launch failed; read launch-runner.log, check discobox ls, then launch it by hand`,
          'status/ready',
          GATES.readySlot,
        )
      } else if (
        status.includes('status/in-progress') &&
        live.length === 0 &&
        !status.some((s) =>
          ['status/blocked', 'status/needs-decision', 'status/needs-input'].includes(s),
        )
      ) {
        flag(
          name,
          `in progress with ${all.length ? 'only an archived box' : 'no box ever'}: relaunch its job, or put it back to ${statusWord(w.config, 'status/ready')} and say why (platform workers' jobs hold no box: check scripts/factory queue list first)`,
          'in progress means a box',
          GATES.inProgressNoBox,
        )
      }
      // The newest comment isn't the bot's: the owner or a reporter spoke and
      // nothing answered (owner, 2026-11-25). waiting-external issues are the
      // waiting-external rule's. A tracking issue collects people's comments
      // on purpose and needs no answer (2026-12-11: #2384, which asks which
      // sandbox providers to support).
      const last = i.comments.at(-1)
      if (
        last &&
        !tracking &&
        !isBot(w, last.author) &&
        !status.includes('status/waiting-external')
      ) {
        flag(
          name,
          `unanswered: ${last.author} at ${last.at.slice(0, 16)}Z${live[0] ? `; box discobox:///${live[0].id}` : ''}: act on it, then comment`,
          'the newest comment is not the bot',
          GATES.sleepingEvent,
        )
      }
    }
  }
  return out
}

export const staleInProgress: Rule = {
  name: RULE,
  gates: [GATES.inProgressNoBox, GATES.newIssue, GATES.readySlot, GATES.sleepingEvent],
  run,
}
