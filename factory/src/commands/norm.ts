// factory norm send: Norm's snapshot (workers, long-lived.md: Norm's hourly
// update). Was scripts/norm-send and scripts/hourly-snapshot.
//
// - Norm sleeps 01:00-16:00 UTC: nothing is sent then.
// - The :35-:49 slot (the :37 cron run) is the hourly snapshot Norm posts
//   from: always sent, and it moves `norm-last`. The other slots are status
//   snapshots, sent only when the snapshot (after its first line, which
//   holds the time) changed since the last one sent (`norm-sent.md`; owner,
//   2026-11-19).
// - The snapshot covers from the last hourly one's end (`norm-last`), and
//   carries the owner's words manager-chat relayed (`norm-owner-words.md`),
//   which a send empties.
// - Norm is found by its `job=norm` tag. The only thing ever typed into it
//   is the snapshot's line (a `sendSnapshot` action, whose line the
//   executor builds): its posting rules are the owner's.
//
// State is in ~/.local/state/discobox-manager/. A dry run unless --apply,
// and a dry run writes nothing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from '../config.ts'
import type { Box, Discobox } from '../discobox.ts'
import type { SnapshotReader } from '../github.ts'
import { noGitHub } from '../github.ts'
import type { Action, Deps, SnapshotWord } from '../plan.ts'
import { boxRef, carryOut } from '../plan.ts'
import { GATES } from '../gates.ts'
import { normAsleep } from '../rules/longlived.ts'
import { parseSnapItems, renderSnapshot, snapBoxes, snapshotQuery } from '../snapshot.ts'
import { projectRead, statusSource } from '../status.ts'
import { MemoryWakeLog, stateDir } from '../state.ts'
import { NORM_JOB, isArchived } from '../world.ts'

/** The :35-:49 slot: the hourly snapshot. */
export const hourlySlot = (now: Date): boolean =>
  now.getUTCMinutes() >= 35 && now.getUTCMinutes() < 50

/** `2026-11-30T17:37:05Z`: the snapshot's times. */
export const isoSecond = (d: Date): string => `${d.toISOString().slice(0, 19)}Z`

/** `20261130T1737Z`: the inbox file's name. */
export const stamp = (d: Date): string => `${d.toISOString().slice(0, 16).replace(/[-:]/g, '')}Z`

export const normBox = (boxes: Box[]): Box | undefined =>
  boxes.find((b) => b.tags.job === NORM_JOB && !isArchived(b))

/** The snapshot past its first line (the title, which holds the times). */
const body = (s: string): string => s.split('\n').slice(1).join('\n')

export type NormDecision =
  | { send: false; message: string; exit: number }
  | { send: true; word: SnapshotWord; hourly: boolean }

/** Whether a built snapshot goes out (pure: the times and files given). */
export function decide(opts: {
  now: Date
  snapshot: string
  lastSent: string | undefined
}): NormDecision {
  if (opts.snapshot.trim() === '')
    return { send: false, message: 'snapshot empty; nothing sent', exit: 1 }
  const hourly = hourlySlot(opts.now)
  if (!hourly && opts.lastSent !== undefined && body(opts.lastSent) === body(opts.snapshot))
    return {
      send: false,
      message: `unchanged since last sent; nothing sent (${stamp(opts.now)})`,
      exit: 0,
    }
  return { send: true, word: hourly ? 'New snapshot' : 'Status update', hourly }
}

/** The owner's words, under their heading, after the snapshot (empty: nothing). */
export function withOwnerWords(snapshot: string, words: string): string {
  if (words === '') return snapshot
  return `${snapshot}\n## What the owner told the manager\n\n${words}`
}

export type NormFiles = {
  read(name: string): string | undefined
  write(name: string, text: string): void
  path(name: string): string
}

export const stateFiles = (dir = stateDir()): NormFiles => ({
  read(name) {
    try {
      return readFileSync(join(dir, name), 'utf8')
    } catch {
      return undefined
    }
  },
  write(name, text) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, name), text)
  },
  path: (name) => join(dir, name),
})

/** The snapshot, from GitHub's search and `discobox ls`. */
export async function buildSnapshot(opts: {
  config: Config
  gh: SnapshotReader
  boxes: Box[]
  since: string
  now: Date
}): Promise<string> {
  const orgs = [...new Set(opts.config.repos.map((r) => r.name.split('/')[0]))]
  const q = `${orgs.map((o) => `org:${o}`).join(' ')} updated:>=${opts.since}`
  // Status from the project once it's the source: its items' Status, else the labels.
  const source = statusSource(opts.config)
  const p = source === 'project' ? projectRead(opts.config) : undefined
  const items = parseSnapItems(await opts.gh.searchAll(snapshotQuery(p), q), p)
  return renderSnapshot({
    source,
    items,
    boxes: snapBoxes(opts.boxes),
    since: opts.since,
    now: isoSecond(opts.now),
    owner: opts.config.owner,
  })
}

export async function normSend(deps: {
  config: Config
  gh: SnapshotReader
  dbx: Discobox
  files: NormFiles
  now: Date
  apply: boolean
  print: (l: string) => void
  printErr: (l: string) => void
  /** Test hook: the executor's other dependencies. */
  exec?: Omit<Deps, 'dbx'>
}): Promise<number> {
  const { now, files } = deps
  if (normAsleep(now)) {
    deps.print('Norm sleeps 01:00-16:00 UTC; nothing sent')
    return 0
  }
  const boxes = await deps.dbx.list()
  const norm = normBox(boxes)
  if (!norm) {
    deps.print('no Norm box')
    return 1
  }
  const since = files.read('norm-last')?.trim() || isoSecond(new Date(now.getTime() - 3600_000))
  let snapshot: string
  try {
    snapshot = await buildSnapshot({ config: deps.config, gh: deps.gh, boxes, since, now })
  } catch (e) {
    deps.printErr(`snapshot failed: ${(e as Error).message}`)
    deps.print('snapshot empty; nothing sent')
    return 1
  }
  const words = files.read('norm-owner-words.md') ?? ''
  const full = withOwnerWords(snapshot, words)
  const d = decide({ now, snapshot: full, lastSent: files.read('norm-sent.md') })
  if (!d.send) {
    deps.print(d.message)
    return d.exit
  }
  const T = stamp(now)
  const local = files.path(`norm-${T}.md`)
  const action: Action = {
    kind: 'sendSnapshot',
    rule: 'norm send',
    box: boxRef(norm),
    local,
    stamp: T,
    word: d.word,
    why: d.hourly ? 'the hourly slot: always sent' : 'changed since the last one sent',
    gate: GATES.longLived,
  }
  if (deps.apply) files.write(`norm-${T}.md`, full)
  const { kept, failures } = await carryOut([action], {
    guard: { config: deps.config, runningWorkers: 0, runningTriage: 0 },
    apply: deps.apply,
    deps: { gh: noGitHub, wakes: new MemoryWakeLog(), ...deps.exec, dbx: deps.dbx },
    print: deps.print,
    printErr: deps.printErr,
  })
  if (!deps.apply || kept.length === 0) return kept.length === 0 ? 1 : 0
  if (failures.length > 0) {
    deps.print('send failed')
    return 1
  }
  files.write('norm-sent.md', full)
  files.write('norm-owner-words.md', '')
  if (d.hourly) files.write('norm-last', `${isoSecond(now)}\n`)
  deps.print(`sent ${d.word} ${T} (${full.split('\n').length - 1} lines)`)
  return 0
}
