// What can be tested: the two sets of rules the factory uses today, and two
// trial checks that are not part of the factory yet.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Source } from './dataset.ts'
import { ROOT } from './dataset.ts'

export type GraderName = 'review' | 'process' | 'steps' | 'upgrade'

export type Grader = {
  name: GraderName
  /** The factory's rules, read from this checkout at each run; null for a trial check, whose rules are its prompt. */
  rules: string | null
  prompt: string
  /** The answers this grader could know. The rest are not counted against it. */
  sources: readonly Source[]
  /** It gives a score out of 100, and passes at 90. */
  scores: boolean
}

export const PASS = 90

export const GRADERS: Record<GraderName, Grader> = {
  review: {
    name: 'review',
    rules: 'worker-skills/pr-review/SKILL.md',
    prompt: 'review.md',
    sources: ['code', 'issue'],
    scores: true,
  },
  process: {
    name: 'process',
    rules: 'worker-skills/pr-check/SKILL.md',
    prompt: 'process.md',
    sources: ['issue', 'process'],
    scores: false,
  },
  steps: { name: 'steps', rules: null, prompt: 'steps.md', sources: ['issue'], scores: false },
  upgrade: { name: 'upgrade', rules: null, prompt: 'upgrade.md', sources: ['code'], scores: false },
}

export function graderNamed(name: string): Grader {
  const g = Object.hasOwn(GRADERS, name) ? GRADERS[name as GraderName] : undefined
  if (!g) throw new Error(`no grader ${name}: use ${Object.keys(GRADERS).join(', ')}`)
  return g
}

/** The full prompt, and a hash of it that says which version of the rules a run used. */
export function promptFor(g: Grader, root = ROOT): { text: string; sha256: string } {
  let text = readFileSync(join(root, 'prompts', g.prompt), 'utf8')
  if (g.rules) {
    const rules = readFileSync(join(root, '../..', g.rules), 'utf8')
    text += `\n\n<rules file="${g.rules}">\n${rules}\n</rules>\n`
  }
  return { text, sha256: createHash('sha256').update(text).digest('hex') }
}

/** What every grader returns. */
export type Finding = { where: string; what: string; blocker: boolean }
export type Result = {
  total?: number
  criteria?: Record<string, number>
  findings: Finding[]
  /** Questions for the owner. */
  questions: string[]
  /** Noticed, and judged not worth a finding. */
  setAside: string[]
  notChecked: string[]
}

/** The code rubric's criteria and their maximums (pr-review, section 5). */
export const CRITERIA = {
  correctness: 25,
  robustness: 15,
  security: 15,
  tests: 15,
  complexity: 10,
  operational: 10,
  scope: 10,
} as const

const strings = { type: 'array', items: { type: 'string' } }

export function schemaFor(g: Grader): object {
  const properties: Record<string, object> = {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          where: { type: 'string' },
          what: { type: 'string' },
          blocker: { type: 'boolean' },
        },
        required: ['where', 'what', 'blocker'],
      },
    },
    questions: strings,
    setAside: strings,
    notChecked: strings,
  }
  if (g.scores) {
    properties['total'] = { type: 'integer', minimum: 0, maximum: 100 }
    properties['criteria'] = {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(CRITERIA).map(([k, max]) => [
          k,
          { type: 'number', minimum: 0, maximum: max },
        ]),
      ),
      required: Object.keys(CRITERIA),
    }
  }
  return { type: 'object', properties, required: Object.keys(properties) }
}

/** Throws when a score contradicts its own criteria. A cap can only lower the total. */
export function checkResult(g: Grader, r: Result): Result {
  if (!Array.isArray(r.findings)) throw new Error('the grader returned no findings list')
  if (!g.scores) return r
  const sum = Object.keys(CRITERIA).reduce((n, k) => n + (r.criteria?.[k] ?? NaN), 0)
  if (typeof r.total !== 'number' || Number.isNaN(sum))
    throw new Error('the grader returned no complete score')
  if (r.total > sum)
    throw new Error(`the total, ${r.total}, is more than its criteria add up to, ${sum}`)
  return r
}
