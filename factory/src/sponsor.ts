// Who sponsors an issue's work (owner, 2026-12-11: "The loop should only
// pickup issues that: 1. Has a person assigned. 2. One of the people
// assigned has put the status/ready label on the issue."). A worker starts
// on an issue only when the newest status/ready on it was put there by one
// of its current assignees, never the bot. The one exception is test-only
// work (owner, 2026-12-11: "the only exception should be 'any change that
// only changes test code'"): an issue a triage verdict labelled `test-only`.
// An issue already being worked on carries on (owner, 2026-12-11: "Anything
// that is already being actively worked on can continue"): callers skip
// this check for an issue with a live box.
import type { LabelEvent } from './github.ts'

export const TEST_ONLY = 'test-only'

type Sponsorable = { labels: string[]; assignees?: string[]; labelEvents?: LabelEvent[] }

/** The assignee who put the newest status/ready on, or undefined. */
export function sponsorOf(i: Sponsorable, bot: string): string | undefined {
  const last = (i.labelEvents ?? []).filter((e) => e.label === 'status/ready').at(-1)
  if (!last?.by || last.by === bot) return undefined
  return (i.assignees ?? []).includes(last.by) ? last.by : undefined
}

/** Why a status/ready issue may not be picked up, or undefined when it may. */
export function unsponsored(i: Sponsorable, bot: string): string | undefined {
  if (i.labels.includes(TEST_ONLY)) return undefined
  if (sponsorOf(i, bot)) return undefined
  return (i.assignees ?? []).length === 0
    ? 'no one is assigned: an assignee puts status/ready on it to start work'
    : 'status/ready was not put on by one of its assignees'
}
