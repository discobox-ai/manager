// factory alive: is the loop alive? (owner, 2026-12-02: workers sat ~11
// hours stopped mid-job while the loop's events were quiet, and nobody
// outside the loop noticed.) A full applied heartbeat records when it ran
// and which flags it printed; this reads that back and says what's wrong:
// no full heartbeat for 30 minutes, or a flag printed for 2 hours without
// being handled. manager-chat runs it every 15 minutes (start §5) and tells
// the owner.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stateDir } from '../state.ts'

export const HEARTBEAT_STALE_MS = 30 * 60 * 1000
export const FLAG_STALE_MS = 2 * 3600 * 1000

/** The last full heartbeat and, for each flag it printed, when it was first seen. */
export type AliveState = { heartbeat: string; flags: Record<string, string> }

export interface AliveLog {
  read(): AliveState | undefined
  record(now: Date, flags: string[]): void
}

/** The flags first seen in `prev` keep that time; the rest start now; gone ones drop. */
export function nextAlive(prev: AliveState | undefined, now: Date, flags: string[]): AliveState {
  const at = now.toISOString()
  return {
    heartbeat: at,
    flags: Object.fromEntries(flags.map((f) => [f, prev?.flags[f] ?? at])),
  }
}

export class FileAliveLog implements AliveLog {
  private readonly path: string
  constructor(path = join(stateDir(), 'factory-alive.json')) {
    this.path = path
  }
  read(): AliveState | undefined {
    try {
      return JSON.parse(readFileSync(this.path, 'utf8')) as AliveState
    } catch {
      return undefined
    }
  }
  record(now: Date, flags: string[]): void {
    const next = nextAlive(this.read(), now, flags)
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`)
    renameSync(tmp, this.path)
  }
}

/** What's wrong, one line each; none: the loop is alive. */
export function aliveReport(s: AliveState | undefined, now: Date): string[] {
  if (!s)
    return ['no full heartbeat recorded: the loop has not run `scripts/factory heartbeat --apply`']
  const out: string[] = []
  const age = now.getTime() - Date.parse(s.heartbeat)
  if (!(age < HEARTBEAT_STALE_MS))
    out.push(
      `no full heartbeat since ${s.heartbeat} (${Math.round(age / 60000)} min): the loop may be stuck or quiet`,
    )
  const old = Object.entries(s.flags)
    // blocked-stale is a backlog worked through a few at a time, never a
    // sign the loop is stuck (2026-12-09: 34 of them buried the real lines).
    .filter(([flag]) => !flag.startsWith('blocked-stale '))
    .filter(([, at]) => now.getTime() - Date.parse(at) >= FLAG_STALE_MS)
    .sort(([, a], [, b]) => a.localeCompare(b))
  for (const [flag, at] of old) out.push(`unhandled since ${at}: ${flag}`)
  return out
}
