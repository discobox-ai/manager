// The discobox CLI: `ls -o json` read once per run, and the few commands the
// factory acts with. Injectable for tests (the Discobox interface).
import { basename, dirname } from 'node:path'

import { loadConfig } from './config.ts'
import { isLocalOnlyJob, isLongLived, isUp, localUp } from './world.ts'
import type { ExecResult } from './exec.ts'
import { run, runOk, sleep } from './exec.ts'

/** The primary session's program state, or 'none' when the box reports none. */
export type AgentState = 'working' | 'idle' | 'done' | 'blocked' | 'error' | 'none'

export type Box = {
  id: string
  name: string
  /** runtimeState: running, starting, stopped, suspended, archived, ... ('' when unknown). */
  state: string
  display: string
  agent: AgentState
  /** When the primary session's program state was last reported ('' when unknown). */
  since: string
  tags: Record<string, string>
  /** The pool's name (`pool.name`), '' when the CLI gives none. */
  pool: string
  createdBy: string
  createdAt: string
  /** `discobox protect`: rm and purge refuse it until a person unprotects it. */
  protected?: boolean
}

export interface Discobox {
  list(): Promise<Box[]>
  start(id: string): Promise<void>
  rm(id: string): Promise<void>
  send(id: string, text: string): Promise<void>
  sendKey(id: string, key: string): Promise<void>
  /** `discobox restart`: brings back a harness that exited to a shell or lost its terminal. */
  restart(id: string): Promise<void>
  screen(id: string): Promise<string>
  /** `discobox cp`: local paths to `<id>:<path>`; recursive for directories. */
  cp(srcs: string[], dest: string, opts?: { recursive?: boolean }): Promise<void>
  /** `discobox exec <id> -- argv`: stdout. It starts a stopped box: callers check first. */
  exec(id: string, argv: string[]): Promise<string>
}

/** What a launch needs beyond the Discobox interface: `run` and `tag`. */
export interface BoxLauncher {
  /** `discobox run ...`: the exit and output, never thrown (a failed run can still make a box). */
  run(args: string[], env: NodeJS.ProcessEnv): Promise<ExecResult>
  tag(id: string, tags: Record<string, string>, description?: string): Promise<void>
}

export const UPGRADE_HINT =
  'the discobox CLI is older than the server: upgrade with `curl -fsSL https://main.discobox.ai | sh` (start skill, 3a)'

type J = Record<string, any> // raw CLI JSON

export function parseBoxes(text: string): Box[] {
  let data: J
  try {
    data = JSON.parse(text) as J
  } catch (e) {
    throw new Error(
      `discobox ls -o json did not print JSON (${(e as Error).message}): ${UPGRADE_HINT}`,
    )
  }
  const list = Array.isArray(data) ? data : data.sandboxes
  if (!Array.isArray(list))
    throw new Error(`discobox ls -o json has no sandboxes list: ${UPGRADE_HINT}`)
  return list.map((b: J): Box => {
    const rt = b.runtime ?? {}
    const sessions: J[] = rt.agentStatus?.sessions ?? []
    const primary = sessions.find((s) => s.primary)
    const agent = (primary?.programStatus?.state ?? 'none') as AgentState
    const tags: Record<string, string> = {}
    for (const [k, v] of Object.entries((b.meta?.tags ?? {}) as J)) tags[k] = String(v ?? '')
    return {
      id: String(b.id),
      name: b.meta?.name ?? b.displayName ?? '',
      state: rt.runtimeState ?? rt.state ?? '',
      display: rt.displayState ?? '',
      agent,
      since: String(primary?.programStatus?.reportedAt ?? ''),
      tags,
      pool: typeof b.pool?.name === 'string' ? b.pool.name : '',
      createdBy: b.createdBySandboxId ?? '',
      createdAt: b.createdAt ?? '',
      ...(b.protected === true ? { protected: true } : {}),
    }
  })
}

/** A decode error from a CLI that can't read the server's answer. */
function cliError(cmd: string, stderr: string): Error {
  const old = /unexpected field|cannot unmarshal|unknown field|decode/i.test(stderr)
  return new Error(
    `discobox ${cmd}: ${stderr.trim().slice(0, 300)}${old ? `: ${UPGRADE_HINT}` : ''}`,
  )
}

export class CliDiscobox implements Discobox, BoxLauncher {
  private cache: Box[] | undefined

  private async cli(args: string[], timeoutMs = 120_000): Promise<string> {
    const r = await run(['discobox', ...args], { timeoutMs })
    if (r.code !== 0) throw cliError(args[0] ?? '', r.stderr || r.stdout)
    return r.stdout
  }

  async list(): Promise<Box[]> {
    this.cache ??= parseBoxes(await this.cli(['ls', '-o', 'json']))
    return this.cache
  }

  /**
   * No box starts on this host's pool while workers.localClosed is true,
   * except a long-lived one (owner, 2026-12-08). start() checks always;
   * send, send-key, exec and cp check a box that isn't up, because each
   * starts a stopped box on the server (2026-12-08: the heartbeat's wakes
   * started five Default workers through send).
   */
  private async guardClosed(id: string, always: boolean): Promise<void> {
    const c = loadConfig()
    const w = c.workers
    if (!w.localClosed) return
    let boxes = await this.list()
    let box = boxes.find((b) => b.id === id)
    // A box made after the listing was cached (a launch's own new box,
    // 2026-12-08): list again before judging it.
    if (!box) {
      this.cache = undefined
      boxes = await this.list()
      box = boxes.find((b) => b.id === id)
    }
    if (box && (isLongLived(box) || (box.pool || w.localPool) !== w.localPool)) return
    if (box && !always && isUp(box)) return
    // A local-only job (validation, main-install) may start there under the cap.
    if (box && isLocalOnlyJob(box) && (isUp(box) || localUp(boxes, c) < w.localOnlyMax)) return
    throw new Error(
      `${id} is on ${box?.pool || w.localPool} and not up, and workers.localClosed is true: only long-lived boxes and up to ${w.localOnlyMax} local-only jobs (workers.localOnlyMax) start there`,
    )
  }

  async start(id: string): Promise<void> {
    await this.guardClosed(id, true)
    try {
      await this.cli(['start', id], 300_000)
    } catch (e) {
      // A box whose guest init died starts and stops again for ever; a repair
      // rebuilds it in place, keeping its workspace (2026-12-09: three boxes
      // crash-looped so; `discobox admin box repair` fixed one).
      if (!/guest init is unavailable/i.test((e as Error).message)) throw e
      await this.cli(['admin', 'box', 'repair', id], 600_000)
    }
  }

  async rm(id: string): Promise<void> {
    const r = await run(['discobox', 'rm', id])
    // A 404: it's already gone (workers, Retire).
    if (r.code !== 0 && !/404|not found/i.test(r.stderr)) throw cliError('rm', r.stderr || r.stdout)
  }

  async send(id: string, text: string): Promise<void> {
    await this.guardClosed(id, false)
    await this.cli(['send', id, text])
  }

  async sendKey(id: string, key: string): Promise<void> {
    await this.guardClosed(id, false)
    await this.cli(['send-key', id, key])
  }

  async restart(id: string): Promise<void> {
    await this.guardClosed(id, false)
    await this.cli(['restart', id], 300_000)
  }

  run(args: string[], env: NodeJS.ProcessEnv): Promise<ExecResult> {
    return run(['discobox', 'run', ...args], { env, timeoutMs: 600_000 })
  }

  async tag(id: string, tags: Record<string, string>, description?: string): Promise<void> {
    const kv = Object.entries(tags).map(([k, v]) => `${k}=${v}`)
    await this.cli(['tag', id, ...kv, ...(description ? ['--description', description] : [])])
  }

  async cp(srcs: string[], dest: string, opts: { recursive?: boolean } = {}): Promise<void> {
    const into = /^(sbx_\w+):/.exec(dest)
    if (into) await this.guardClosed(into[1]!, false)
    try {
      await this.cli(['cp', ...(opts.recursive ? ['-r', '-q'] : []), '--', ...srcs, dest], 300_000)
    } catch (e) {
      // A box on an older image refuses a directory copy from a newer CLI
      // ("unsupported copy member DISCOBOX-COPY-LINKS"; 2026-12-08, every
      // long-lived box). Send the same files as a tar through exec instead.
      const m = /^(sbx_\w+):(.+)$/.exec(dest)
      if (!opts.recursive || !m || !/unsupported copy member/.test((e as Error).message)) throw e
      await this.tarCopy(srcs, m[1]!, m[2]!)
    }
  }

  /** Copies srcs into the box's directory dir (relative to its home) as a tar over exec. */
  private async tarCopy(srcs: string[], id: string, dir: string): Promise<void> {
    const parents = new Set(srcs.map((s) => dirname(s)))
    if (parents.size !== 1) throw new Error('tarCopy: sources must share one directory')
    const tar = await run(['tar', '-C', [...parents][0]!, '-cz', ...srcs.map((s) => basename(s))], {
      timeoutMs: 60_000,
      encoding: 'base64',
    })
    if (tar.code !== 0) throw new Error(`tar: ${tar.stderr.trim().slice(0, 300)}`)
    const into = dir.replace(/\/+$/, '').replace(/^~\//, '')
    const r = await run(
      [
        'discobox',
        'exec',
        id,
        '--',
        'sh',
        '-c',
        'cd && mkdir -p "$1" && base64 -d | tar -xz -C "$1"',
        'sh',
        into,
      ],
      { timeoutMs: 300_000, input: tar.stdout },
    )
    if (r.code !== 0) throw cliError('exec', r.stderr || r.stdout)
  }

  async exec(id: string, argv: string[]): Promise<string> {
    await this.guardClosed(id, false)
    return this.cli(['exec', id, '--', ...argv], 120_000)
  }

  async screen(id: string): Promise<string> {
    return runOk(['discobox', 'admin', 'terminal', 'screen', id, 'primary'], { timeoutMs: 60_000 })
  }
}

/** How many lines at the bottom of a screen count (workers, Read a worker's state). */
export const SCREEN_BOTTOM = 15

/** The bottom of a live screen, without the blank rows below the last text. */
export function screenBottom(screen: string, n = SCREEN_BOTTOM): string[] {
  const lines = screen.replace(/\r/g, '').split('\n')
  while (lines.length > 0 && (lines.at(-1) ?? '').trim() === '') lines.pop()
  return lines.slice(-n)
}

/**
 * A dialog's marks: a cursor on a numbered option (`❯ 1. Yes`, also inside
 * a `│` box), or a dialog's key hints. scripts/wake took any `❯` for the
 * prompt, and so a dialog's cursor for a place to type.
 */
const DIALOG = [
  /^[\s│|]*[❯›>]\s*\d+\.\s/,
  /Enter to (select|confirm)/i,
  /Esc to cancel/i,
  /^[\s│|]*Do you want to /,
]
/** The harness's input line (`❯ `, Codex's `› `), or its footer. */
const PROMPT = [/^[\s│]*[❯›](\s|$)/, /^> /, /bypass permissions/, /for shortcuts/]

export type ScreenState = 'prompt' | 'dialog' | 'shell' | 'unknown'

/**
 * A bare shell at the bottom: the harness exited (2026-12-08, Codex boxes
 * after a host restart). Its prompt (`user@host:/path$`) is no harness
 * prompt, and a line typed there runs as a command.
 */
const SHELL = /^[\w.-]+@[\w.-]+:\S*[$#]\s*$/
/** A harness still starting under its prompt (Codex). */
const STARTING = /Waiting for startup|Resuming session/i
/** What `discobox capture` says for a box whose terminal is gone. */
export const NO_TERMINAL = /terminal had ended|exec has ended|has no terminal/i

/**
 * What the bottom of a live screen shows: a dialog (typing would answer
 * it), the harness's prompt (a line can be typed; a working harness queues
 * it), or neither yet (booting). Judged only by the bottom lines: an old
 * dialog in scrollback was once reported long after it was answered.
 */
export function screenState(screen: string): ScreenState {
  const bottom = screenBottom(screen)
  if (bottom.some((l) => DIALOG.some((re) => re.test(l)))) return 'dialog'
  if (SHELL.test(bottom.at(-1) ?? '')) return 'shell'
  // Codex draws its prompt before it can take input: a line typed while it
  // says this sits in the composer unsent (2026-12-08, the #2084 rebase box).
  if (bottom.some((l) => STARTING.test(l))) return 'unknown'
  if (bottom.some((l) => PROMPT.some((re) => re.test(l)))) return 'prompt'
  return 'unknown'
}

/**
 * A notice the harness shows on resume that asks nothing of the job
 * (2026-12-09: Claude Code's "Autocompact now defaults to 400k tokens"
 * picker, with no countdown, held resumed workers). Enter takes its default,
 * "Apply (all models)". Escape no longer dismisses it: since 2026-12-31 it
 * quits Claude Code to the shell, leaving the worker at a bare prompt.
 */
const DISMISSABLE = [/Autocompact now defaults to/i]
export const dismissable = (screen: string): boolean => DISMISSABLE.some((re) => re.test(screen))

/** A harness prompt waiting for input, and no dialog, at the bottom of a screen. */
export const atPrompt = (screen: string): boolean => screenState(screen) === 'prompt'

/** Thrown when a dialog is open: nothing was typed. */
export class DialogOpenError extends Error {}

export type WakeTiming = { pollMs: number; tries: number }

/**
 * Wakes a box: start it, wait (up to 3 minutes) for its harness prompt,
 * type one line, Enter, and see the harness take it. A dialog on the
 * screen stops it before typing.
 */
export async function wake(
  d: Discobox,
  id: string,
  line: string,
  timing: WakeTiming = { pollMs: 10_000, tries: 18 },
  /** Runs once the box is at its prompt, before the line is typed. */
  beforeType?: () => Promise<void>,
): Promise<void> {
  try {
    await d.start(id)
  } catch {
    // Already running, or starting: the prompt check below decides.
  }
  let ready = false
  let restarted = false
  let escapes = 0
  for (let i = 0; i < timing.tries && !ready; i++) {
    await sleep(timing.pollMs)
    let gone = false
    const text = await d.screen(id).catch((e: Error) => {
      gone = NO_TERMINAL.test(e.message)
      return ''
    })
    const state = screenState(text)
    // The harness exited to a shell, or the terminal ended: restart the box
    // once and wait for the harness again; typing now would run the line as
    // a command (2026-12-08, "bash: Manager: command not found").
    if ((state === 'shell' || gone) && !restarted) {
      restarted = true
      await d.restart(id)
      continue
    }
    if (state === 'shell')
      throw new Error(`${id}: still a bare shell after a restart; nothing typed`)
    if (state === 'dialog' && dismissable(text) && escapes < 3) {
      escapes++
      await d.sendKey(id, 'Enter')
      continue
    }
    if (state === 'dialog')
      throw new DialogOpenError(
        `${id}: a dialog is open at the bottom of its screen; typing would answer it, so nothing was typed (workers, Type into a worker)`,
      )
    ready = state === 'prompt'
  }
  if (!ready)
    throw new Error(
      `${id}: no harness prompt after ${(timing.pollMs * timing.tries) / 1000}s; nothing typed`,
    )
  if (beforeType) await beforeType()
  const before = await d.screen(id).catch(() => '')
  await d.send(id, line)
  await d.sendKey(id, 'Enter')
  await confirmTaken(d, id, line, before, timing.pollMs)
}

/** The harness at work: Claude Code's spinner line, Codex's status line. */
const WORKING = /esc to interrupt/i
/** The input line's marker, and what follows it on that row. */
const COMPOSER = /^[\s│]*[❯›>](?:\s(.*))?$/

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** The bottom of a screen split at its input line: the rows above it, and its text. */
function composer(screen: string): { above: string; text: string } {
  const bottom = screenBottom(screen, 40)
  for (let i = bottom.length - 1; i >= 0; i--) {
    const m = COMPOSER.exec(bottom[i]!)
    if (m) return { above: squash(bottom.slice(0, i).join(' ')), text: squash(m[1] ?? '') }
  }
  return { above: squash(bottom.join(' ')), text: '' }
}

const count = (hay: string, needle: string): number => hay.split(needle).length - 1

/**
 * Whether the harness took a typed line: it is working (or opened a dialog
 * for it), or the line's start shows above the input line more often than
 * before it was typed. 'held' when the line still sits in the input line.
 */
export function lineTaken(before: string, after: string, line: string): 'taken' | 'held' | 'no' {
  const state = screenState(after)
  if (state === 'dialog') return 'taken'
  const want = squash(line).slice(0, 40)
  const now = composer(after)
  // A composer holding the line's start (a placeholder's text doesn't match).
  const head = want.slice(0, 20)
  if (head !== '' && now.text.startsWith(head)) return 'held'
  if (state === 'prompt' && screenBottom(after).some((l) => WORKING.test(l))) return 'taken'
  if (want !== '' && count(now.above, want) > count(composer(before).above, want)) return 'taken'
  return 'no'
}

/**
 * After Enter, look (up to 3 polls) for the harness taking the line; Enter
 * once more if it still sits in the input line. Throws when it never shows,
 * so a heartbeat's `once` key isn't spent and the next heartbeat types it
 * again (2026-12-15: four wakes lost in a server restart; the keys and Enter
 * "succeeded", the boxes never saw them, and the keys were recorded).
 */
async function confirmTaken(
  d: Discobox,
  id: string,
  line: string,
  before: string,
  pollMs: number,
): Promise<void> {
  let reEntered = false
  for (let i = 0; i < 3; i++) {
    await sleep(pollMs)
    const after = await d.screen(id).catch(() => '')
    const seen = lineTaken(before, after, line)
    if (seen === 'taken') return
    if (seen === 'held' && !reEntered) {
      reEntered = true
      await d.sendKey(id, 'Enter')
    }
  }
  throw new Error(`${id}: typed the line but the box didn't take it; will retry`)
}

/** The manager's own box id, from DISCOBOX_ADDRESS (discobox://<host>/<sbx id>). */
export function selfId(env: NodeJS.ProcessEnv = process.env): string {
  const m = /\/(sbx_[a-z0-9]+)$/.exec(env.DISCOBOX_ADDRESS ?? '')
  return m?.[1] ?? ''
}
