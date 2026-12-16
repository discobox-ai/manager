// waiting-external: issues waiting on someone outside the project (owner,
// 2026-11-24: "add a label to indicate that we are waiting on an external
// party for an issue ... And then for issues like that auto close after 30
// days"). docs/labels.md, Status: Waiting external.
//
// For each open issue with the label:
//   - someone other than the bot and the owner commented since the label
//     went on: the wait is over; the label comes off and the issue goes back
//     to triage (no status label).
//   - 30 days since the label, no such comment: a closing comment addressed
//     to them, and closed as not planned. Anyone can reopen it.
//   - no comment by the bot or the owner since the label (or the day before
//     it) @-mentions the outside party: the loop posts one that asks them
//     directly, never only about them in the third person (owner,
//     2026-11-24).
//   - otherwise it waits; nothing to print.
import { GATES } from '../gates.ts'
import type { LabelEvent, WaitingIssue } from '../github.ts'
import { statusEventsOf } from '../status.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'
import { botLogins, loginIn, owners } from '../config.ts'

const RULE = 'waiting-external'
const LABEL = 'status/waiting-external'
const DAYS = 30
const DAY_MS = 86_400_000

const MENTION = /(?<![A-Za-z0-9`/])@([A-Za-z0-9-]+)/g

export type Verdict =
  | { kind: 'replied'; age: number }
  | { kind: 'closed'; age: number; who: string[] }
  | { kind: 'unasked'; age: number }
  | { kind: 'waiting'; age: number }

export function judge(
  i: WaitingIssue,
  owner: string | string[],
  bot: string | readonly string[],
  now: Date,
  /** Its status changes (src/status.ts statusEventsOf); its label events by default. */
  events: LabelEvent[] = i.labelEvents,
): Verdict | undefined {
  const since = events
    .filter((e) => e.label === LABEL)
    .map((e) => e.at)
    .sort()
    .at(-1)
  if (!since) return undefined
  const sinceMs = Date.parse(since)
  const age = Math.floor((now.getTime() - sinceMs) / DAY_MS)
  const ours = (login: string) =>
    (Array.isArray(owner) ? owner.includes(login) : login === owner) || loginIn(bot, login)
  if (i.comments.some((c) => c.at > since && !ours(c.author))) return { kind: 'replied', age }
  // The asking comment may come just before the label: count the day before.
  const asked = [
    ...new Set(
      i.comments
        .filter((c) => Date.parse(c.at) >= sinceMs - DAY_MS && ours(c.author))
        .flatMap((c) => [...c.body.matchAll(MENTION)].map((m) => m[1] ?? ''))
        .filter((l) => l && !ours(l)),
    ),
  ]
  if (age >= DAYS) {
    const who = asked.length > 0 ? asked : i.author && !ours(i.author) ? [i.author] : []
    return { kind: 'closed', age, who }
  }
  if (asked.length === 0) return { kind: 'unasked', age }
  return { kind: 'waiting', age }
}

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    for (const i of repo.waiting) {
      const v = judge(i, owners(w.config), botLogins(w.config), w.now, statusEventsOf(w.config, i))
      if (!v) continue
      const name = ref(repo.name, i.number)
      const gate = GATES.waitingExternal
      if (v.kind === 'replied') {
        out.push({
          kind: 'label',
          rule: RULE,
          target: { type: 'issue', repo: repo.name, number: i.number },
          add: [],
          remove: [LABEL],
          why: `the outside party replied (waited ${v.age}d): back to triage`,
          gate,
        })
      } else if (v.kind === 'closed') {
        const who = v.who.map((l) => `@${l}`).join(' ')
        out.push({
          kind: 'closeIssue',
          rule: RULE,
          repo: repo.name,
          number: i.number,
          reason: 'not_planned',
          comment: `${who ? `${who}, c` : 'C'}losing this for now: it was waiting on details from you, and nothing has come in ${DAYS} days. Comment here with them (or reopen it) and it goes straight back to triage.`,
          why: `no reply in ${v.age}d`,
          gate,
        })
      } else if (v.kind === 'unasked') {
        out.push({
          kind: 'flag',
          rule: RULE,
          subject: name,
          what: `waiting ${v.age}d, but no comment since the label @-mentions the outside party: post one asking them directly ("@login, could you ...")`,
          why: 'unasked',
          gate,
        })
      }
    }
  }
  return out
}

export const waitingExternal: Rule = { name: RULE, gates: [GATES.waitingExternal], run }
