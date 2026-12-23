// factory item-status <owner/repo#N> [<Status>] [--apply]: one issue's or
// PR's Status in the Factory project, read or set by hand (docs/labels.md,
// Status in the Factory project). Once status comes from the project
// (statusSource: project), this is how the loop moves an item a rule
// doesn't: what `gh issue edit --add-label status/...` did before.
//
// With no Status: prints its Status (or "not in the project", and the
// status labels it is read from until project-sync adds it). With one (an
// option, "In review", or the label it was, status/in-review): a dry run
// unless --apply, which adds the item to the project if it isn't in it and
// sets its Status. No status label is written.
import type { Config } from '../config.ts'
import type { ItemStatusReader, ProjectWriter } from '../status.ts'
import { ProjectStatus, statusMode, statusNamed } from '../status.ts'

export const ITEM_STATUS_USAGE =
  'usage: factory item-status <owner/repo#N> [<Status>] [--restamp] [--apply]'

export async function itemStatus(opts: {
  config: Pick<Config, 'github'>
  gh: ItemStatusReader & ProjectWriter
  ref: string | undefined
  status: string | undefined
  apply: boolean
  /**
   * Set the Status again when it already is that one, so a new wait starts
   * now: it passes through Paused, which no rule acts on, and back (owner-answer
   * reads a Status change after the answer; GitHub records none for the same
   * value).
   */
  restamp?: boolean
  print: (l: string) => void
  printErr: (l: string) => void
}): Promise<number> {
  const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(opts.ref ?? '')
  if (!m) {
    opts.printErr(ITEM_STATUS_USAGE)
    return 2
  }
  const p = opts.config.github.project
  if (!p) {
    opts.printErr('item-status: manager.yaml has no github.project')
    return 2
  }
  const repo = m[1]!
  const number = Number(m[2])
  const ref = `${repo}#${number}`
  const now = await opts.gh.itemStatus(repo, number, p)
  const shown =
    now.itemId === undefined
      ? `not in the project (labels: ${now.labels.filter((l) => l.startsWith('status/')).join(', ') || 'none'})`
      : JSON.stringify(now.status || 'no Status')
  if (opts.status === undefined) {
    opts.print(`${ref}: ${shown}`)
    return 0
  }
  const want = statusNamed(opts.status)
  if (!want) {
    opts.printErr(`item-status: "${opts.status}" is no Status option (docs/labels.md)`)
    return 2
  }
  const same = now.itemId !== undefined && now.status === want
  if (same && !opts.restamp) {
    opts.print(`${ref}: already ${JSON.stringify(want)} (--restamp sets it again)`)
    return 0
  }
  if (same) {
    opts.print(`${ref}: Status ${shown} set again, through "Paused"`)
    if (!opts.apply) return 0
    const status = new ProjectStatus(opts.gh, p)
    const at = { itemId: now.itemId!, contentId: now.nodeId }
    await status.set({ repo, number }, 'Paused', at)
    await status.set({ repo, number }, want, at)
    return 0
  }
  opts.print(`${ref}: Status ${shown} -> ${JSON.stringify(want)}`)
  if (!opts.apply) return 0
  if (statusMode(opts.config) === 'labels') {
    opts.printErr(
      'not applied: github.project writes nothing (statusWrite false); docs/labels.md, Status in the Factory project',
    )
    return 1
  }
  await new ProjectStatus(opts.gh, p).set({ repo, number }, want, {
    ...(now.itemId ? { itemId: now.itemId } : {}),
    contentId: now.nodeId,
  })
  return 0
}
