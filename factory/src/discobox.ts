// The discobox CLI: `ls -o json` read once per run, and the few commands the
// factory acts with. Injectable for tests (the Discobox interface).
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
  tags: Record<string, string>
  /** The pool's name (`pool.name`), '' when the CLI gives none. */
  pool: string
  createdBy: string
  createdAt: string
}

export interface Discobox {
  list(): Promise<Box[]>
  start(id: string): Promise<void>
  rm(id: string): Promise<void>
  send(id: string, text: string): Promise<void>
  sendKey(id: string, key: string): Promise<void>
  screen(id: string): Promise<string>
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
      tags,
      pool: typeof b.pool?.name === 'string' ? b.pool.name : '',
      createdBy: b.createdBySandboxId ?? '',
      createdAt: b.createdAt ?? '',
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

  async start(id: string): Promise<void> {
    await this.cli(['start', id], 300_000)
  }

  async rm(id: string): Promise<void> {
    const r = await run(['discobox', 'rm', id])
    // A 404: it's already gone (workers, Retire).
    if (r.code !== 0 && !/404|not found/i.test(r.stderr)) throw cliError('rm', r.stderr || r.stdout)
  }

  async send(id: string, text: string): Promise<void> {
    await this.cli(['send', id, text])
  }

  async sendKey(id: string, key: string): Promise<void> {
    await this.cli(['send-key', id, key])
  }

  run(args: string[], env: NodeJS.ProcessEnv): Promise<ExecResult> {
    return run(['discobox', 'run', ...args], { env, timeoutMs: 600_000 })
  }

  async tag(id: string, tags: Record<string, string>, description?: string): Promise<void> {
    const kv = Object.entries(tags).map(([k, v]) => `${k}=${v}`)
    await this.cli(['tag', id, ...kv, ...(description ? ['--description', description] : [])])
  }

  async screen(id: string): Promise<string> {
    return runOk(['discobox', 'admin', 'terminal', 'screen', id, 'primary'], { timeoutMs: 60_000 })
  }
}

/** A harness prompt waiting for input, at the bottom of a screen. */
export function atPrompt(screen: string): boolean {
  const tail = screen.split('\n').slice(-8).join('\n')
  return /bypass permissions|for shortcuts|❯|^> /m.test(tail)
}

export type WakeTiming = { pollMs: number; tries: number }

/**
 * Wakes a box the way scripts/wake does: start it, wait (up to 3 minutes)
 * for its harness prompt, type one line, Enter.
 */
export async function wake(
  d: Discobox,
  id: string,
  line: string,
  timing: WakeTiming = { pollMs: 10_000, tries: 18 },
): Promise<void> {
  try {
    await d.start(id)
  } catch {
    // Already running, or starting: the prompt check below decides.
  }
  let ready = false
  for (let i = 0; i < timing.tries && !ready; i++) {
    await sleep(timing.pollMs)
    ready = atPrompt(await d.screen(id).catch(() => ''))
  }
  if (!ready)
    throw new Error(
      `${id}: no harness prompt after ${(timing.pollMs * timing.tries) / 1000}s; nothing typed`,
    )
  await d.send(id, line)
  await d.sendKey(id, 'Enter')
}

/** The manager's own box id, from DISCOBOX_ADDRESS (discobox://<host>/<sbx id>). */
export function selfId(env: NodeJS.ProcessEnv = process.env): string {
  const m = /\/(sbx_[a-z0-9]+)$/.exec(env.DISCOBOX_ADDRESS ?? '')
  return m?.[1] ?? ''
}
