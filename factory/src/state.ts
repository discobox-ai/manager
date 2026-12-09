// The one piece of local state the factory keeps: which one-shot wakes it
// has already sent, so a rule that wakes once per event (a head, a label)
// doesn't wake the same box every heartbeat. A cache in docs/state.md's
// sense: losing it costs at most one repeated wake.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const stateDir = (): string => join(homedir(), '.local', 'state', 'discobox-manager')

export interface WakeLog {
  has(key: string): boolean
  record(key: string): void
}

const KEEP_MS = 30 * 24 * 3600 * 1000

export class FileWakeLog implements WakeLog {
  private readonly path: string
  private readonly entries: Record<string, string>

  constructor(path = join(stateDir(), 'factory-wakes.json')) {
    this.path = path
    let entries: Record<string, string> = {}
    try {
      entries = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>
    } catch {
      // Missing or unreadable: a cache, start empty.
    }
    const cutoff = Date.now() - KEEP_MS
    this.entries = Object.fromEntries(
      Object.entries(entries).filter(([, at]) => Date.parse(at) > cutoff),
    )
  }

  has(key: string): boolean {
    return key in this.entries
  }

  record(key: string): void {
    this.entries[key] = new Date().toISOString()
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, `${JSON.stringify(this.entries, null, 2)}\n`)
    renameSync(tmp, this.path)
  }

  /** Drops a key, read fresh from disk (another process may have written since). */
  forget(key: string): void {
    let entries: Record<string, string> = {}
    try {
      entries = JSON.parse(readFileSync(this.path, 'utf8')) as Record<string, string>
    } catch {
      return
    }
    if (!(key in entries)) return
    delete entries[key]
    delete this.entries[key]
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, `${JSON.stringify(entries, null, 2)}\n`)
    renameSync(tmp, this.path)
  }
}

export class MemoryWakeLog implements WakeLog {
  readonly keys = new Set<string>()
  constructor(keys: string[] = []) {
    for (const k of keys) this.keys.add(k)
  }
  has(key: string): boolean {
    return this.keys.has(key)
  }
  record(key: string): void {
    this.keys.add(key)
  }
}
