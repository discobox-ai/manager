// The saved pull requests (cases.json) and the answer key (answers.json).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const ROOT = join(import.meta.dirname, '..')
export const REPO = 'discobox-ai/discobox'

/** What a reader needs to see the problem: the code, the issue's text, the worker's report, or the sponsor's wishes. */
export const SOURCES = ['code', 'issue', 'process', 'intent'] as const
export type Source = (typeof SOURCES)[number]

export const EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const
export type Effort = (typeof EFFORTS)[number]

/** One pull request frozen at one commit. */
export type Case = {
  /** `<pr>-<first 7 characters of sha>` */
  id: string
  pr: number
  sha: string
  /** The commit the change is compared with. */
  base: string
  /** The PR and issue text is read as it stood at this time. */
  before: string
  /** known: people raised a problem at this commit. clean: people approved it and raised none. */
  kind: 'known' | 'clean'
  effort: Effort
  /** The Merge score the factory gave this commit at the time; null when it had none. */
  factoryScore: number | null
}

/** One problem a person raised. */
export type Answer = {
  id: string
  pr: number
  /** The case that shows it; null when no saved case does. */
  case: string | null
  source: Source
  category: string
  summary: string
  /** The comment that raised it. */
  comment: string
  at: string
  /** The commit the comment is about had already scored 90 or more when it was written. */
  after90: boolean
}

export type Dataset = { cases: Case[]; answers: Answer[] }

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))
export const writeJson = (path: string, value: unknown): void =>
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n')

export function loadDataset(root = ROOT): Dataset {
  const d: Dataset = {
    cases: readJson(join(root, 'cases.json')) as Case[],
    answers: readJson(join(root, 'answers.json')) as Answer[],
  }
  const problems = check(d)
  if (problems.length) throw new Error(`the dataset is not valid:\n  ${problems.join('\n  ')}`)
  return d
}

export function saveDataset(d: Dataset, root = ROOT): void {
  const problems = check(d)
  if (problems.length)
    throw new Error(`not saved, the dataset is not valid:\n  ${problems.join('\n  ')}`)
  writeJson(join(root, 'cases.json'), d.cases)
  writeJson(join(root, 'answers.json'), d.answers)
}

/** Everything wrong with a dataset, one line each. */
export function check(d: Dataset): string[] {
  const out: string[] = []
  const cases = new Map<string, Case>()
  for (const c of d.cases) {
    if (cases.has(c.id)) out.push(`case ${c.id} is there twice`)
    cases.set(c.id, c)
    for (const k of ['sha', 'base'] as const)
      if (!/^[0-9a-f]{40}$/.test(c[k])) out.push(`case ${c.id}: ${k} is not a full commit SHA`)
    if (c.id !== caseId(c.pr, c.sha))
      out.push(`case ${c.id}: its id should be ${caseId(c.pr, c.sha)}`)
    if (Number.isNaN(Date.parse(c.before))) out.push(`case ${c.id}: before is not a time`)
    if (c.kind !== 'known' && c.kind !== 'clean')
      out.push(`case ${c.id}: kind is ${String(c.kind)}`)
    if (!EFFORTS.includes(c.effort)) out.push(`case ${c.id}: effort is ${String(c.effort)}`)
  }
  const ids = new Set<string>()
  const used = new Set<string>()
  for (const a of d.answers) {
    if (ids.has(a.id)) out.push(`answer ${a.id} is there twice`)
    ids.add(a.id)
    if (!SOURCES.includes(a.source)) out.push(`answer ${a.id}: source is ${String(a.source)}`)
    if (!a.comment.startsWith(`https://github.com/${REPO}/pull/${a.pr}#`))
      out.push(`answer ${a.id}: its comment is not on PR ${a.pr}`)
    if (a.case === null) continue
    const c = cases.get(a.case)
    if (!c) out.push(`answer ${a.id}: there is no case ${a.case}`)
    else if (c.pr !== a.pr) out.push(`answer ${a.id}: case ${a.case} is another PR`)
    else if (c.kind === 'clean') out.push(`answer ${a.id}: case ${a.case} is marked clean`)
    used.add(a.case)
  }
  for (const c of d.cases)
    if (c.kind === 'known' && !used.has(c.id))
      out.push(`case ${c.id} is marked known but has no answer`)
  return out
}

export const caseId = (pr: number, sha: string): string => `${pr}-${sha.slice(0, 7)}`
