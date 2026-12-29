// Who sponsors an issue's work (owner, 2026-12-11: "The loop should only
// pickup issues that: 1. Has a person assigned. 2. One of the people
// assigned has put the status/ready label on the issue."). A worker starts
// on an issue only when the newest status/ready on it was put there by one
// of its current assignees, never the bot. The one exception is test-only
// work (owner, 2026-12-11: "the only exception should be 'any change that
// only changes test code'"): an issue a triage verdict labelled `test-only`,
// and a flaky test's fix, `type/flake` (owner, 2026-12-16: "make flaky tests never need a sponsor and also immediately go through").
// On a security mirror there is no exception (owner, 2026-12-29, the
// security plan: "Require sponsorship for security issues even when the fix
// only touches tests or addresses a flaky failure").
// An issue already being worked on carries on (owner, 2026-12-11: "Anything
// that is already being actively worked on can continue"): callers skip
// this check for an issue with a live box.
import { loginIn } from './config.ts'
import type { LabelEvent, StatusEvent } from './github.ts'
import { statusEventsIn } from './status.ts'

export const TEST_ONLY = 'test-only'
/** A flaky test's fix needs no sponsor either (owner, 2026-12-16: "make flaky tests never need a sponsor and also immediately go through"). */
export const FLAKE = 'type/flake'

type Sponsorable = {
  labels: string[]
  assignees?: string[]
  labelEvents?: LabelEvent[]
  /** Its Status changes in the Factory project, read once status comes from it. */
  statusEvents?: StatusEvent[]
  projectItemId?: string
}

/**
 * The assignee who put status/ready on, or undefined: the newest person (not
 * the bot) to put it on, among the label events read. The bot putting it
 * back on (a box retired mid-job) keeps the person's sponsorship; the bot
 * alone never sponsors. With status from the Factory project (`source`
 * project), it's whoever last moved it to Ready there, or, newer, put the
 * status/ready label on: a sponsorship given with the label before the
 * cutover, while dual write moved the card as the bot, still counts.
 */
export function sponsorOf(
  i: Sponsorable,
  bot: string | readonly string[],
  source: 'labels' | 'project' = 'labels',
): string | undefined {
  const events = [...statusEventsIn(source, i)]
  if (source === 'project' && i.projectItemId !== undefined) events.push(...(i.labelEvents ?? []))
  const last = events
    .filter((e) => e.label === 'status/ready' && !!e.by && !loginIn(bot, e.by))
    .sort((a, b) => a.at.localeCompare(b.at))
    .at(-1)
  if (!last?.by) return undefined
  return (i.assignees ?? []).includes(last.by) ? last.by : undefined
}

/** Why a status/ready issue may not be picked up, or undefined when it may. */
export function unsponsored(
  i: Sponsorable,
  bot: string | readonly string[],
  source: 'labels' | 'project' = 'labels',
  /** The issue is in a security mirror: test-only and flake work need a sponsor too. */
  mirror = false,
): string | undefined {
  if (!mirror && (i.labels.includes(TEST_ONLY) || i.labels.includes(FLAKE))) return undefined
  if (sponsorOf(i, bot, source)) return undefined
  return (i.assignees ?? []).length === 0
    ? source === 'project'
      ? 'no one is assigned: an assignee moves it to Ready to start work'
      : 'no one is assigned: an assignee puts status/ready on it to start work'
    : source === 'project'
      ? 'not moved to Ready by one of its assignees'
      : 'status/ready was not put on by one of its assignees'
}
