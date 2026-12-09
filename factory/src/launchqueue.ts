// The heartbeat's launches (owner, 2026-12-09: "yes build it, we need to fix
// this crap", after reviews and ready issues the heartbeat had flagged sat for
// hours waiting for the loop to launch them). A launch takes minutes, so the
// heartbeat doesn't run it: it queues it here and starts one background
// runner, which launches the queue one at a time through `factory launch`,
// with every gate that command applies, and exits when the queue is empty.
import { spawn } from 'node:child_process'
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { repoRoot } from './config.ts'
import { stateDir } from './state.ts'

/**
 * `factory launch`'s exit code when it made a box but couldn't finish it
 * (tag it, label its issue): the launch is not retried, since a second box
 * would duplicate it; `factory status` lists the box as untagged.
 */
export const LAUNCH_BOX_UNFINISHED = 3

/**
 * `factory launch`'s exit code when the pool couldn't deliver the new box its
 * source (archil's pool agent not ready, 2026-12-09): the box was removed, or
 * said it couldn't be. The runner puts the launch back at the head of the
 * queue and holds every launch for HOLD_MINUTES, then tries again: one probe
 * a hold, not one dead box per queued launch.
 */
export const LAUNCH_POOL_DOWN = 4
export const HOLD_MINUTES = 10

export type Hold = { until: string; why: string }

/** The pool hold, a JSON file in the state directory. */
export class LaunchHold {
  readonly path: string
  constructor(path = join(stateDir(), 'launch-hold.json')) {
    this.path = path
  }

  /** The hold in force at `now`, if any. */
  active(now = new Date()): Hold | undefined {
    try {
      const h = JSON.parse(readFileSync(this.path, 'utf8')) as Hold
      return Date.parse(h.until) > now.getTime() ? h : undefined
    } catch {
      return undefined
    }
  }

  set(why: string, now = new Date()): Hold {
    const h = { until: new Date(now.getTime() + HOLD_MINUTES * 60_000).toISOString(), why }
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(this.path, `${JSON.stringify(h)}\n`)
    return h
  }
}

export type QueuedLaunch = { key: string; argv: string[]; at: string }

/** The queue, a JSON array in the state directory, oldest first. */
export class LaunchQueue {
  readonly path: string
  constructor(path = join(stateDir(), 'launch-queue.json')) {
    this.path = path
  }

  read(): QueuedLaunch[] {
    try {
      const v: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      return Array.isArray(v) ? (v as QueuedLaunch[]) : []
    } catch {
      return []
    }
  }

  private write(q: QueuedLaunch[]): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, `${JSON.stringify(q, null, 2)}\n`)
    renameSync(tmp, this.path)
  }

  /** Adds a launch unless one with the same key is already waiting. */
  add(key: string, argv: string[], now = new Date()): boolean {
    const q = this.read()
    if (q.some((e) => e.key === key)) return false
    q.push({ key, argv, at: now.toISOString() })
    this.write(q)
    return true
  }

  /** Puts a launch back at the head of the queue. */
  unshift(e: QueuedLaunch): void {
    const q = this.read().filter((x) => x.key !== e.key)
    this.write([e, ...q])
  }

  /** Takes the oldest launch off the queue. */
  shift(): QueuedLaunch | undefined {
    const q = this.read()
    const first = q.shift()
    if (first) this.write(q)
    return first
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Holds the runner's lock file, or says another live runner has it. */
export function takeLock(path: string): (() => void) | undefined {
  mkdirSync(dirname(path), { recursive: true })
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(path, 'wx')
      writeFileSync(fd, String(process.pid))
      closeSync(fd)
      return () => {
        try {
          unlinkSync(path)
        } catch {
          // Already gone.
        }
      }
    } catch {
      const pid = Number(readFileSync(path, 'utf8').trim())
      if (pid && alive(pid)) return undefined
      // A runner that died: its lock is stale.
      unlinkSync(path)
    }
  }
  return undefined
}

export const RUNNER_LOCK = () => join(stateDir(), 'launch-runner.lock')
export const RUNNER_LOG = () => join(stateDir(), 'launch-runner.log')

/** Launches the queue one at a time until it's empty; returns how many ran. */
export async function runLaunches(
  queue: LaunchQueue,
  lockPath: string,
  launch: (argv: string[]) => Promise<number>,
  log: (line: string) => void,
  /** Called with a launch's key when it failed, so the heartbeat queues it again. */
  failed: (key: string) => void = () => {},
  hold?: LaunchHold,
  /** Why a queued launch is no longer wanted (a box already does it), checked just before it runs. */
  stale: (e: QueuedLaunch) => Promise<string | undefined> = async () => undefined,
): Promise<number> {
  const held = hold?.active()
  if (held) {
    log(`${new Date().toISOString()} held until ${held.until}: ${held.why}`)
    return 0
  }
  const release = takeLock(lockPath)
  if (!release) return 0
  let n = 0
  try {
    for (let e = queue.shift(); e; e = queue.shift()) {
      const why = await stale(e).catch(() => undefined)
      if (why) {
        log(`${new Date().toISOString()} ${e.key}: skipped: ${why}`)
        continue
      }
      log(`${new Date().toISOString()} launch ${e.key}: factory launch ${e.argv.join(' ')} --apply`)
      try {
        const code = await launch([...e.argv, '--apply'])
        log(`${new Date().toISOString()} ${e.key}: exit ${code}`)
        // A refused or failed launch (a dirty checkout, a usage error, no
        // box made) is queued again by the next heartbeat (2026-12-09); one
        // that made a box it couldn't finish is not.
        if (code === LAUNCH_POOL_DOWN) {
          // The pool can't deliver source: every launch behind this one would
          // leave a dead box too (2026-12-09). Keep them all queued and stop.
          queue.unshift(e)
          const h = (hold ?? new LaunchHold()).set(`the pool couldn't deliver ${e.key}'s source`)
          log(
            `${new Date().toISOString()} ${e.key}: the pool is down; holding launches until ${h.until}`,
          )
          n++
          break
        }
        if (code === LAUNCH_BOX_UNFINISHED)
          log(
            `${new Date().toISOString()} ${e.key}: a box was made but not finished; not retried (factory status lists it untagged)`,
          )
        else if (code !== 0) failed(e.key)
      } catch (err) {
        log(`${new Date().toISOString()} ${e.key}: failed: ${(err as Error).message}`)
        failed(e.key)
      }
      n++
    }
  } finally {
    release()
  }
  return n
}

/** Starts the runner in the background, detached; a running one makes it exit at once. */
export function startRunner(): void {
  mkdirSync(stateDir(), { recursive: true })
  const out = openSync(RUNNER_LOG(), 'a')
  const child = spawn(join(repoRoot, 'scripts', 'factory'), ['launch-runner'], {
    detached: true,
    stdio: ['ignore', out, out],
  })
  child.unref()
  closeSync(out)
}

/**
 * A queued pr-review whose PR already has a review box made at or after the
 * time the review became due (the key's `@<ms>`): the heartbeat queued it
 * while an earlier key's launch for the same PR was still waiting
 * (2026-12-09: two reviews of #2181 at one head, 84 and 81).
 */
export function staleReview(
  key: string,
  boxes: { tags: Record<string, string>; createdAt: string }[],
): string | undefined {
  const m = /^pr-review:(.+)#(\d+)@(\d+)$/.exec(key)
  if (!m) return undefined
  const [, repo, pr, due] = m
  const b = boxes.find(
    (x) =>
      x.tags.job === 'pr-review' &&
      x.tags.repo === repo &&
      x.tags.pr === pr &&
      Date.parse(x.createdAt) >= Number(due),
  )
  return b ? `a review of ${repo}#${pr} was already started after it was due` : undefined
}
