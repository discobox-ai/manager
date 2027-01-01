import type { Answer, Case, Dataset } from '../src/dataset.ts'
import { REPO } from '../src/dataset.ts'
import type { Run } from '../src/run.ts'

export const sha = (c: string): string => c.repeat(40)
export const aCase = (pr: number, over: Partial<Case> = {}): Case => ({
  id: `${pr}-aaaaaaa`,
  pr,
  sha: sha('a'),
  base: sha('b'),
  before: '2026-12-20T00:00:00Z',
  kind: 'known',
  effort: 'medium',
  factoryScore: 100,
  ...over,
})
export const anAnswer = (id: string, pr: number, over: Partial<Answer> = {}): Answer => ({
  id,
  pr,
  case: `${pr}-aaaaaaa`,
  source: 'code',
  category: 'edge_case',
  summary: `the secret summary of ${id}`,
  comment: `https://github.com/${REPO}/pull/${pr}#issuecomment-1`,
  at: '2026-12-20T00:00:00Z',
  after90: true,
  ...over,
})
export const data: Dataset = {
  cases: [aCase(1), aCase(2, { kind: 'clean' })],
  answers: [
    anAnswer('F01', 1),
    anAnswer('F02', 1, { source: 'issue' }),
    anAnswer('F03', 1, { source: 'process' }),
  ],
}
const criteria = {
  correctness: 25,
  robustness: 15,
  security: 15,
  tests: 15,
  complexity: 10,
  operational: 10,
  scope: 10,
}
export const result = (total: number, findings = 0) => ({
  total,
  criteria,
  findings: Array.from({ length: findings }, (_, i) => ({
    where: `a.go:${i + 1}`,
    what: `problem ${i + 1}`,
    blocker: false,
  })),
  questions: [],
  setAside: [],
  notChecked: [],
})
export const aRun = (over: Partial<Run> = {}): Run => ({
  grader: 'review',
  at: '2027-01-01T00:00:00.000Z',
  rules: null,
  promptSha256: 'one',
  commit: 'abc',
  model: 'opus',
  attempts: [
    {
      id: '1-aaaaaaa.1',
      case: '1-aaaaaaa',
      effort: 'medium',
      result: result(85, 2),
      models: ['m'],
    },
    {
      id: '2-aaaaaaa.1',
      case: '2-aaaaaaa',
      effort: 'medium',
      result: result(95, 1),
      models: ['m'],
    },
  ],
  marks: {},
  ...over,
})
