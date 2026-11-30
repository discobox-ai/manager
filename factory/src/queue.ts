// The manager loop's durable to-do list: what it was asked or decided to do
// and hasn't finished. A conversation is not a record (owner, 2026-11-20:
// "it shouldn't just try to remember it from the conversation but instead
// record things"). One JSON line per entry in
// ~/.local/state/discobox-manager/queue.jsonl (QUEUE_FILE overrides), the
// format scripts/queue wrote, so the existing queue still reads.
//
// An entry for something GitHub already records (an issue labelled
// status/ready waiting for a slot) isn't needed: the label is the queue.
// Use this for the rest: an instruction from the owner, a wake or copy-in a
// box is owed, a launch held for load or disk with no label to show it, a
// check to make later.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stateDir } from './state.ts'

export type Entry = {
  id: number
  at: string
  text: string
  ref: string
  ownerWords: string
  after: string
  status: 'open' | 'done' | 'dropped'
  closedAt?: string
  note?: string
}

export const queuePath = (env: NodeJS.ProcessEnv = process.env): string =>
  env.QUEUE_FILE || join(stateDir(), 'queue.jsonl')

/** `2026-11-30T17:37Z`: the queue's times, as `date -u +%Y-%m-%dT%H:%MZ` wrote them. */
export const minute = (d: Date): string => `${d.toISOString().slice(0, 16)}Z`

export function parseQueue(text: string): Entry[] {
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l, i) => {
      try {
        return JSON.parse(l) as Entry
      } catch (e) {
        throw new Error(`queue line ${i + 1} is not JSON: ${(e as Error).message}`)
      }
    })
}

export const formatQueue = (entries: Entry[]): string =>
  entries.map((e) => `${JSON.stringify(e)}\n`).join('')

export function add(
  entries: Entry[],
  text: string,
  opts: { ref?: string; ownerWords?: string; after?: string },
  now: Date,
): Entry {
  const id = Math.max(0, ...entries.map((e) => e.id)) + 1
  return {
    id,
    at: minute(now),
    text,
    ref: opts.ref ?? '',
    ownerWords: opts.ownerWords ?? '',
    after: opts.after ?? '',
    status: 'open',
  }
}

/** Marks an entry done or dropped, with a note; entries untouched if the id isn't there. */
export function close(
  entries: Entry[],
  id: number,
  status: 'done' | 'dropped',
  note: string,
  now: Date,
): Entry[] {
  return entries.map((e) =>
    e.id === id ? { ...e, status, closedAt: minute(now), ...(note ? { note } : {}) } : e,
  )
}

/** The list lines scripts/queue printed: open entries (or all), oldest first. */
export function listLines(entries: Entry[], all: boolean): string[] {
  return entries
    .filter((e) => all || e.status === 'open')
    .map(
      (e) =>
        `#${e.id} ${e.at} [${e.status}] ${e.text}` +
        (e.ref ? ` (${e.ref})` : '') +
        (e.after ? ` after: ${e.after}` : '') +
        (e.ownerWords ? `\n     owner: ${e.ownerWords}` : '') +
        (e.note ? `\n     note: ${e.note}` : ''),
    )
}

export class QueueFile {
  readonly path: string
  constructor(path = queuePath()) {
    this.path = path
  }
  read(): Entry[] {
    try {
      return parseQueue(readFileSync(this.path, 'utf8'))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw e
    }
  }
  write(entries: Entry[]): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, formatQueue(entries))
    renameSync(tmp, this.path)
  }
}

export const QUEUE_USAGE = `factory queue add "<what to do>" [--ref discobox#1400] [--owner-words "<quote>"] [--after "load<100"]
factory queue list [--all]        # open entries, oldest first
factory queue done ID [note]      # finished
factory queue drop ID [why]       # no longer wanted`

/** `factory queue ...`: returns the exit code; prints through `print`. */
export function queueCommand(
  argv: string[],
  q: QueueFile,
  now: Date,
  print: (l: string) => void,
  printErr: (l: string) => void,
): number {
  const [cmd = 'list', ...rest] = argv
  const usage = (msg: string) => {
    printErr(`${msg}\n${QUEUE_USAGE}`)
    return 2
  }
  switch (cmd) {
    case 'add': {
      const [text, ...flags] = rest
      if (!text) return usage('queue add: what to do?')
      const opts: { ref?: string; ownerWords?: string; after?: string } = {}
      for (let i = 0; i < flags.length; i += 2) {
        const v = flags[i + 1]
        if (v === undefined) return usage(`queue add: ${flags[i]} needs a value`)
        if (flags[i] === '--ref') opts.ref = v
        else if (flags[i] === '--owner-words') opts.ownerWords = v
        else if (flags[i] === '--after') opts.after = v
        else return usage(`unknown: ${flags[i]}`)
      }
      const entries = q.read()
      const e = add(entries, text, opts, now)
      q.write([...entries, e])
      print(`queued #${e.id}: ${text}`)
      return 0
    }
    case 'list':
      for (const l of listLines(q.read(), rest[0] === '--all')) print(l)
      return 0
    case 'done':
    case 'drop': {
      const id = Number(rest[0])
      if (!Number.isInteger(id)) return usage(`queue ${cmd}: which ID?`)
      const status = cmd === 'done' ? 'done' : 'dropped'
      q.write(close(q.read(), id, status, rest[1] ?? '', now))
      print(`#${id} ${status}`)
      return 0
    }
    default:
      return usage(`unknown queue command ${cmd}`)
  }
}
