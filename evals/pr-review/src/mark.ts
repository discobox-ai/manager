// Marks a run against the answer key. AI marks the known problems first. A
// person confirms, and a person alone says whether any other finding is real.
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AskFn } from './claude.ts'
import { pool } from './claude.ts'
import type { Answer, Dataset } from './dataset.ts'
import { ROOT } from './dataset.ts'
import { GRADERS } from './graders.ts'
import type { Attempt, KnownVerdict, Mark, Run, Verdict } from './run.ts'
import { KNOWN_VERDICTS, OTHER_VERDICTS } from './run.ts'

/** The known problems a run's grader could have found in one case. */
export const expected = (d: Dataset, r: Run, caseId: string): Answer[] =>
  d.answers.filter((a) => a.case === caseId && GRADERS[r.grader].sources.includes(a.source))

type Reply = {
  marks: { id: string; verdict: KnownVerdict; findings: number[]; why: string }[]
}
const SCHEMA = {
  type: 'object',
  properties: {
    marks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          verdict: { enum: [...KNOWN_VERDICTS] },
          findings: { type: 'array', items: { type: 'integer' } },
          why: { type: 'string' },
        },
        required: ['id', 'verdict', 'findings', 'why'],
      },
    },
  },
  required: ['marks'],
}

/** Checks one AI reply: every known problem marked once, and each "found" names a real finding. */
export function readMarks(a: Attempt, want: Answer[], reply: Reply): Record<string, Mark> {
  const n = a.result?.findings.length ?? 0
  const out: Record<string, Mark> = {}
  for (const w of want) {
    const m = reply.marks.filter((x) => x.id === w.id)
    if (m.length !== 1 || !m[0]) throw new Error(`${a.id}: ${w.id} was marked ${m.length} times`)
    const { verdict, findings, why } = m[0]
    if (findings.some((i) => i < 1 || i > n))
      throw new Error(`${a.id}: ${w.id} names a finding that is not there`)
    if ((verdict === 'found' || verdict === 'partly') && !findings.length)
      throw new Error(`${a.id}: ${w.id} is ${verdict} but names no finding`)
    out[`${a.id}:${w.id}`] = {
      verdict,
      by: 'ai',
      why,
      ...(verdict === 'found' || verdict === 'partly' ? { findings } : {}),
    }
  }
  return out
}

/**
 * Marks what is not marked yet. Marks a person made are never replaced. A
 * reading whose marks fail is named in `failed` and left unmarked, so that
 * marking again asks only about it.
 */
export async function markRun(
  d: Dataset,
  r: Run,
  o: { ask: AskFn; model: string; concurrency: number; log: (l: string) => void },
): Promise<{ run: Run; failed: string[] }> {
  const prompt = readFileSync(join(ROOT, 'prompts/mark.md'), 'utf8')
  const empty = mkdtempSync(join(tmpdir(), 'pr-review-eval-mark-'))
  try {
    const todo = r.attempts.flatMap((a) => {
      const want = expected(d, r, a.case).filter((w) => !r.marks[`${a.id}:${w.id}`])
      return a.result && want.length ? [{ a, want }] : []
    })
    const settled = await pool(todo, o.concurrency, async ({ a, want }) => {
      const findings = (a.result?.findings ?? []).map((f, i) => ({ number: i + 1, ...f }))
      const setAside = [...(a.result?.setAside ?? []), ...(a.result?.questions ?? [])]
      if (!findings.length && !setAside.length)
        return readMarks(a, want, {
          marks: want.map((w) => ({
            id: w.id,
            verdict: 'missed',
            findings: [],
            why: 'The grader reported nothing.',
          })),
        })
      const input = {
        known: want.map((w) => ({ id: w.id, problem: w.summary })),
        findings,
        setAside,
      }
      const reply = await o.ask({
        prompt: `${prompt}\n\n${JSON.stringify(input, null, 2)}\n`,
        schema: SCHEMA,
        model: o.model,
        effort: 'medium',
        cwd: empty,
        files: false,
      })
      o.log(`${a.id}: marked ${want.length}`)
      return readMarks(a, want, reply.value as Reply)
    })
    const marks = { ...r.marks }
    const failed: string[] = []
    for (const [i, s] of settled.entries()) {
      if (s.status === 'fulfilled') Object.assign(marks, s.value)
      else failed.push(`${todo[i]?.a.id}: ${(s.reason as Error).message}`)
    }
    return { run: { ...r, marks }, failed }
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
}

/** The findings no known problem accounts for, as `<attempt>:x<n>`. */
export function extras(d: Dataset, r: Run, a: Attempt): string[] {
  const used = new Set(
    expected(d, r, a.case).flatMap((w) => r.marks[`${a.id}:${w.id}`]?.findings ?? []),
  )
  return (a.result?.findings ?? []).flatMap((_, i) =>
    used.has(i + 1) ? [] : [`${a.id}:x${i + 1}`],
  )
}

/** A person's marks, as `<key>=<verdict>`. Each is named, so that nobody confirms a mark unread. */
export function confirm(d: Dataset, r: Run, args: string[]): Run {
  const marks = { ...r.marks }
  for (const arg of args) {
    const [key = '', verdict = ''] = arg.split('=')
    const a = r.attempts.find((x) => key.startsWith(`${x.id}:`))
    const item = a ? key.slice(a.id.length + 1) : ''
    const known = a !== undefined && expected(d, r, a.case).some((w) => w.id === item)
    const finding =
      a !== undefined && /^x\d+$/.test(item) && a.result?.findings[Number(item.slice(1)) - 1]
    if (!known && !finding) throw new Error(`${arg}: this run has no ${key}`)
    const allowed: readonly Verdict[] = known ? KNOWN_VERDICTS : OTHER_VERDICTS
    if (!allowed.includes(verdict as Verdict)) throw new Error(`${arg}: use ${allowed.join(', ')}`)
    const { findings, ...old } = marks[key] ?? {}
    marks[key] = {
      ...old,
      verdict: verdict as Verdict,
      by: 'person',
      ...(findings && (verdict === 'found' || verdict === 'partly') ? { findings } : {}),
    }
  }
  return { ...r, marks }
}
