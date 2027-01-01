// One question to Claude, with no way to reach anything but the folder it is given.
import { run } from '../../../factory/src/exec.ts'

export type Ask = {
  prompt: string
  schema: object
  model: string
  effort: string
  /** The only folder it can read. */
  cwd: string
  /** false: no tools at all, for a question whose whole input is the prompt. */
  files: boolean
}
export type Reply = { value: unknown; models: string[]; costUsd: number; seconds: number }
export type AskFn = (a: Ask) => Promise<Reply>

/**
 * `--restricted` keeps the file tools inside cwd and ignores the person's
 * settings and hooks. `--safe-mode` leaves out CLAUDE.md files, skills and
 * plugins. `--tools` leaves out the shell and the web. So a reviewer cannot
 * open the answer key or the real pull request, whatever a PR's text says.
 */
export const claudeArgs = (a: Ask): string[] => [
  'claude',
  '-p',
  '--restricted',
  '--safe-mode',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--tools',
  a.files ? 'Read,Grep,Glob' : '',
  '--model',
  a.model,
  '--effort',
  a.effort,
  '--output-format',
  'json',
  '--json-schema',
  JSON.stringify(a.schema),
]

export const ask: AskFn = async (a) => {
  const started = Date.now()
  const r = await run(claudeArgs(a), { cwd: a.cwd, input: a.prompt, timeoutMs: 45 * 60_000 })
  let out: Record<string, unknown>
  try {
    out = JSON.parse(r.stdout) as Record<string, unknown>
  } catch {
    throw new Error(`claude exited ${r.code}: ${(r.stderr || r.stdout).trim().slice(0, 400)}`)
  }
  if (r.code !== 0 || out['is_error'] || out['structured_output'] === undefined)
    throw new Error(
      `claude gave no answer (${String(out['subtype'])}): ${String(out['result'] ?? r.stderr).slice(0, 400)}`,
    )
  return {
    value: out['structured_output'],
    models: Object.keys((out['modelUsage'] as object | undefined) ?? {}),
    costUsd: Number(out['total_cost_usd'] ?? 0),
    seconds: Math.round((Date.now() - started) / 1000),
  }
}

/**
 * Runs fn over items, at most n at a time, and keeps their order. One item that
 * fails does not stop the others or lose their results, which cost money.
 */
export async function pool<T, R>(
  items: T[],
  n: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = []
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i] as T) }
      } catch (reason) {
        out[i] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
  return out
}
