// Snoozed PRs: seen, not approved, set aside until something happens on them.
// A snooze records the PR's activity mark (its head commit and its latest
// comment, review or timeline event) and lasts only while that mark stands.
// Kept in <data>/snoozed.json.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATA_DIR } from './config.ts'

import type { Report } from './data.ts'

const FILE = join(DATA_DIR, 'snoozed.json')
const snoozes: Map<string, { mark: string; at: string }> = load()

function load() {
  try {
    if (existsSync(FILE))
      return new Map(Object.entries(JSON.parse(readFileSync(FILE, 'utf8')))) as Map<
        string,
        { mark: string; at: string }
      >
  } catch {}
  return new Map<string, { mark: string; at: string }>()
}
function save() {
  writeFileSync(FILE + '.tmp', JSON.stringify(Object.fromEntries(snoozes), null, 1))
  renameSync(FILE + '.tmp', FILE)
}

const key = (r: Report) => `${r.repo}#${r.number}`
// What "something changed" compares: a new commit, or anything newer in the
// conversation or the timeline (comments, reviews, labels, ready/draft, ...).
export function activityMark(r: Report): string {
  const times = [
    ...(r.conversation ?? []).map((c) => c.createdAt),
    ...(r.timeline ?? []).map((e) => e.at),
  ]
    .filter(Boolean)
    .sort()
  return `${r.headSha}|${times[times.length - 1] ?? ''}`
}

export const isSnoozed = (r: Report) => snoozes.get(key(r))?.mark === activityMark(r)
export const snoozedAt = (r: Report) => (isSnoozed(r) ? snoozes.get(key(r))!.at : null)

export function setSnoozed(r: Report, on: boolean) {
  if (on) snoozes.set(key(r), { mark: activityMark(r), at: new Date().toISOString() })
  else snoozes.delete(key(r))
  save()
}

// Issues: snoozed until the issue's updatedAt moves (a comment, a label, an edit).
type IssueLike = { repo: string; number: number; updatedAt: string }
const ikey = (i: IssueLike) => `${i.repo}#i${i.number}`
export const isIssueSnoozed = (i: IssueLike) => snoozes.get(ikey(i))?.mark === i.updatedAt
export function setIssueSnoozed(i: IssueLike, on: boolean) {
  if (on) snoozes.set(ikey(i), { mark: i.updatedAt, at: new Date().toISOString() })
  else snoozes.delete(ikey(i))
  save()
}
