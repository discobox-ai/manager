// Runs one grader over the saved cases, and the file a run is kept in.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runOk } from '../../../factory/src/exec.ts'
import type { AskFn } from './claude.ts'
import { pool } from './claude.ts'
import type { Case, Effort } from './dataset.ts'
import { ROOT, writeJson } from './dataset.ts'
import type { Grader, GraderName, Result } from './graders.ts'
import { checkResult, promptFor, schemaFor } from './graders.ts'

/** One reading of one case. */
export type Attempt = {
  /** `<case>.<n>`, n from 1. */
  id: string
  case: string
  effort: Effort
  result?: Result
  /** Why there is no result. */
  error?: string
  models?: string[]
  costUsd?: number
  seconds?: number
}

/**
 * For a known problem: found, partly found, dismissed (the grader noticed it and
 * set it aside), or missed. For any other finding: real, or false-alarm.
 */
export const KNOWN_VERDICTS = ['found', 'partly', 'dismissed', 'missed'] as const
export const OTHER_VERDICTS = ['real', 'false-alarm'] as const
export type KnownVerdict = (typeof KNOWN_VERDICTS)[number]
export type Verdict = KnownVerdict | (typeof OTHER_VERDICTS)[number]
export type Mark = { verdict: Verdict; by: 'ai' | 'person'; why?: string; findings?: number[] }

export type Run = {
  grader: GraderName
  at: string
  /** Anything about how this file was made that its other fields do not say. */
  note?: string
  rules: string | null
  /** Hash of the prompt and the rules together: two runs with the same hash used the same rules. */
  promptSha256: string
  /** This repository's commit, with `+changes` when the rules or prompts had uncommitted edits. */
  commit: string
  model: string
  attempts: Attempt[]
  /** By `<attempt>:<answer id>` for a known problem, `<attempt>:x<n>` for the attempt's nth finding. */
  marks: Record<string, Mark>
}

export const readRun = (path: string): Run => JSON.parse(readFileSync(path, 'utf8')) as Run
export function writeRun(path: string, r: Run): void {
  mkdirSync(dirname(path), { recursive: true })
  writeJson(path, r)
}

async function commitNow(g: Grader): Promise<string> {
  const top = join(ROOT, '../..')
  const head = (await runOk(['git', '-C', top, 'rev-parse', '--short=12', 'HEAD'])).trim()
  const paths = ['evals/pr-review/prompts', ...(g.rules ? [g.rules] : [])]
  const dirty = await runOk(['git', '-C', top, 'status', '--porcelain', '--', ...paths])
  return dirty ? `${head}+changes` : head
}

export type RunOptions = {
  repeat: number
  concurrency: number
  model: string
  now: Date
  ask: AskFn
  prepare: (c: Case) => Promise<string>
  log: (line: string) => void
}

export async function runGrader(g: Grader, cases: Case[], o: RunOptions): Promise<Run> {
  const { text, sha256 } = promptFor(g)
  const todo = cases.flatMap((c) =>
    Array.from({ length: o.repeat }, (_, i) => ({ c, id: `${c.id}.${i + 1}` })),
  )
  const dirs = new Map<string, string>()
  for (const c of cases) dirs.set(c.id, await o.prepare(c))
  const commit = await commitNow(g)
  const settled = await pool(todo, o.concurrency, async ({ c, id }): Promise<Attempt> => {
    const base = { id, case: c.id, effort: c.effort }
    try {
      const reply = await o.ask({
        prompt: text,
        schema: schemaFor(g),
        model: o.model,
        effort: c.effort,
        cwd: dirs.get(c.id) as string,
        files: true,
      })
      const result = checkResult(g, reply.value as Result)
      o.log(
        `${id}: ${result.total === undefined ? '' : `${result.total}/100, `}${result.findings.length} findings`,
      )
      return {
        ...base,
        result,
        models: reply.models,
        costUsd: reply.costUsd,
        seconds: reply.seconds,
      }
    } catch (e) {
      const error = (e as Error).message
      o.log(`${id}: failed: ${error}`)
      return { ...base, error }
    }
  })
  return {
    grader: g.name,
    at: o.now.toISOString(),
    rules: g.rules,
    promptSha256: sha256,
    commit,
    model: o.model,
    // Each reading catches its own failure, so that the run file names it.
    attempts: settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : [])),
    marks: {},
  }
}
