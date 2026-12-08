// Child processes: never swallow stderr, always time out.
import { spawn } from 'node:child_process'

export type ExecResult = {
  code: number
  stdout: string
  stderr: string
}

export type ExecOptions = {
  timeoutMs?: number
  input?: string
  env?: NodeJS.ProcessEnv
  cwd?: string
  /** stdout's encoding: base64 carries binary output (a tar) as text. */
  encoding?: 'utf8' | 'base64'
}

export class ExecError extends Error {
  readonly result: ExecResult
  constructor(cmd: string[], result: ExecResult) {
    const err = result.stderr.trim() || result.stdout.trim()
    super(`${cmd.join(' ')} exited ${result.code}${err ? `: ${err.slice(0, 500)}` : ''}`)
    this.result = result
  }
}

/** Runs cmd and returns its output; a non-zero exit is returned, not thrown. */
export function run(cmd: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  const [bin, ...args] = cmd
  if (!bin) throw new Error('run: empty command')
  const timeoutMs = opts.timeoutMs ?? 120_000
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env: opts.env ?? process.env, cwd: opts.cwd, stdio: 'pipe' })
    const out: Buffer[] = []
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${cmd.join(' ')} timed out after ${timeoutMs / 1000}s`))
    }, timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(new Error(`${bin}: ${e.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(out).toString(opts.encoding ?? 'utf8'),
        stderr,
      })
    })
    if (opts.input !== undefined) child.stdin.end(opts.input)
    else child.stdin.end()
  })
}

/** Runs cmd and returns stdout; a non-zero exit throws with its stderr. */
export async function runOk(cmd: string[], opts: ExecOptions = {}): Promise<string> {
  const r = await run(cmd, opts)
  if (r.code !== 0) throw new ExecError(cmd, r)
  return r.stdout
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
