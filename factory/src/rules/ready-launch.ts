// ready-launch: an issue that is status/ready with no live box, and a
// sponsor (src/sponsor.ts: an assignee put status/ready on, or it's
// test-only; owner, 2026-12-11), gets its
// worker from the heartbeat itself, through the launch queue (owner,
// 2026-12-09: ready issues sat for hours with free slots while the loop
// launched by hand). Each queues one `factory launch next --repo R --issue
// N`, for that issue only (a bare next started another issue in its place),
// which routes the skill (triage, ADR, fast track, delivery) with all
// its gates; at most BATCH a run, so a backlog doesn't flood the pool.
//
// gates.md rows: "`status/ready` and a free slot"; "New issue, no `status/*`
// label, in a migrated repository" (`launch next` routes it to triage-issue).
import { GATES } from '../gates.ts'
import { TRACKING } from '../labels.ts'
import type { Action } from '../plan.ts'
import type { World } from '../world.ts'
import { botLogin } from '../config.ts'
import { unsponsored } from '../sponsor.ts'
import { boxesForIssue, isLive, mayLaunch } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'ready-launch'
export const BATCH = 5
/** A queued launch for an issue isn't queued again for this long (a slow launch can be untagged for a while). */
const AGAIN_MS = 6 * 3600 * 1000

function run(w: World): Action[] {
  const out: Action[] = []
  const bucket = Math.floor(w.now.getTime() / AGAIN_MS)
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      if (out.length >= BATCH) return out
      // Ready, or new: no status label, no triage verdict waiting to be
      // applied, not a tracking issue (2026-12-09: #2287 and #2288 sat
      // untriaged; gates.md says a new issue gets its triage worker).
      const ready = i.labels.includes('status/ready')
      const untriaged =
        !i.labels.some((l) => l.startsWith('status/')) && !i.verdict && !i.labels.includes(TRACKING)
      if (!ready && !untriaged) continue
      // A flake report skips triage: it's filed type/flake, priority/high,
      // status/ready (gates.md, New issue). One filed with no labels sat
      // with neither (2026-12-09, #2297): label it, and launch next run.
      if (!ready && i.title.startsWith('Flaky: ')) {
        out.push({
          kind: 'label',
          rule: RULE,
          target: { type: 'issue', repo: repo.name, number: i.number },
          add: ['type/flake', 'priority/high', 'status/ready'],
          remove: [],
          why: 'a flake report skips triage',
          gate: GATES.newIssue,
        })
        continue
      }
      if (boxesForIssue(w, repo.name, i.number).some(isLive)) continue
      // Only work a person sponsors starts (owner, 2026-12-11: "One of the
      // people assigned has put the status/ready label on the issue"), or
      // test-only work. An issue with a live box carries on (above).
      if (ready && unsponsored(i, botLogin(w.config))) continue
      // Triage and delivery are separate launches of one issue: a key per
      // stage, or the triage's key holds its delivery for six hours
      // (2026-12-09, vm#294 and vm#295).
      const once = `${ready ? 'ready' : 'triage'}:${repo.name}#${i.number}@${bucket}`
      if (w.wakes.has(once) || !mayLaunch(w, i.number)) continue
      out.push({
        kind: 'launch',
        rule: RULE,
        job: 'next',
        repo: repo.name,
        issue: i.number,
        argv: ['next', '--repo', repo.name, '--issue', String(i.number)],
        once,
        why: ready ? `status/ready with no box` : 'new, with no status label: triage',
        gate: ready ? GATES.readySlot : GATES.newIssue,
      })
    }
  }
  return out
}

export const readyLaunch: Rule = { name: RULE, gates: [GATES.readySlot, GATES.newIssue], run }
