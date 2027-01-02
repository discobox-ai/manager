import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AskFn } from '../src/claude.ts'
import { check } from '../src/dataset.ts'
import type { ClosedPr } from '../src/load.ts'
import { accept, draft, headAt, remarks, retried, scoreAt, seenBefore } from '../src/load.ts'
import { aCase, data, sha } from './helpers.ts'

const page = { pageInfo: { hasNextPage: false } }
const url = (n: number, i: number) =>
  `https://github.com/discobox-ai/discobox/pull/${n}#issuecomment-${i}`
const note = (login: string, body: string, createdAt: string, n = 7, i = 1) => ({
  author: { login },
  body,
  createdAt,
  url: url(n, i),
})
const SCORE = `**Merge score** at \`${sha('c')}\`: **96/100 · Merge as is** (concern: none)`
function pr(over: Partial<ClosedPr> = {}): ClosedPr {
  return {
    number: 7,
    title: 'A change',
    closedAt: '2027-01-02T00:00:00Z',
    updatedAt: '2027-01-02T00:00:00Z',
    mergedAt: '2027-01-02T00:00:00Z',
    baseRefOid: sha('b'),
    comments: {
      ...page,
      nodes: [
        note('discobox-bot', SCORE, '2027-01-01T10:00:00Z'),
        note('someone', '**Merge gate** at `ccccccc`: **not auto-merged**', '2027-01-01T10:30:00Z'),
        note('someone', 'Please handle the empty list.', '2027-01-01T11:00:00Z', 7, 2),
      ],
    },
    reviews: {
      ...page,
      nodes: [
        {
          author: { login: 'someone' },
          body: '',
          url: url(7, 3),
          submittedAt: '2027-01-01T12:00:00Z',
          state: 'APPROVED',
          commit: null,
        },
      ],
    },
    reviewThreads: { ...page, nodes: [] },
    commits: { nodes: [{ commit: { oid: sha('d'), committedDate: '2027-01-01T15:00:00Z' } }] },
    timelineItems: { nodes: [] },
    ...over,
  }
}
const reply =
  (problems: object[]): AskFn =>
  () =>
    Promise.resolve({ value: { problems }, models: [], costUsd: 0, seconds: 0 })
const problem = {
  remark: 1,
  summary: 'It fails on an empty list',
  category: 'edge_case',
  source: 'code',
  quote: 'Please handle the empty list.',
}
const opts = (ask: AskFn) => ({
  ask,
  model: 'opus',
  concurrency: 1,
  resolve: (s: string) => Promise.resolve({ sha: s, base: sha('b') }),
})

test("only people's own words are remarks, not the factory's comments from a person's account", () => {
  assert.deepEqual(
    remarks(pr()).map((r) => r.body),
    ['Please handle the empty list.'],
  )
})

test('a remark is about the head at the time, not a later push', () => {
  assert.equal(headAt(pr(), '2027-01-01T11:00:00Z'), 'ccccccc')
  assert.equal(headAt(pr(), '2027-01-01T16:00:00Z'), sha('d'))
  assert.equal(headAt(pr(), '2026-12-01T00:00:00Z'), null)
})

test('a drafted problem gets a case at its commit, and joins only on yes', async () => {
  const d = await draft(
    [pr({ comments: { ...page, nodes: pr().comments.nodes.toSpliced(1, 1) } })],
    opts(reply([problem])),
  )
  assert.deepEqual(
    d.cases.map((c) => [c.id, c.kind, c.factoryScore, c.keep]),
    [['7-ccccccc', 'known', 96, '?']],
  )
  assert.deepEqual(
    d.answers.map((a) => [a.case, a.after90]),
    [['7-ccccccc', true]],
  )
  assert.throws(() => accept(data, d), /2 drafts still need/)
  for (const x of [...d.cases, ...d.answers]) x.keep = 'yes'
  const next = accept(data, d)
  assert.deepEqual(check(next), [])
  const last = next.answers.at(-1)
  assert.equal(last?.id, 'F04')
  assert.ok(last && !('quote' in last) && !('keep' in last))
})

test('a new problem joins a case that is already saved, and the saved case stays as it is', async () => {
  const d = await draft(
    [pr({ comments: { ...page, nodes: pr().comments.nodes.toSpliced(1, 1) } })],
    opts(reply([problem])),
  )
  for (const x of [...d.cases, ...d.answers]) x.keep = 'yes'
  const saved = { ...data, cases: [...data.cases, aCase(7, { id: '7-ccccccc', sha: sha('c') })] }
  const next = accept(saved, d)
  assert.deepEqual(next.cases, saved.cases)
  assert.equal(next.answers.at(-1)?.case, '7-ccccccc')
  assert.deepEqual(check(next), [])
})

test('a comment the answer key already cites is flagged, unless a person said no to it', async () => {
  const d = await draft([pr()], opts(reply([problem])))
  assert.deepEqual(seenBefore(data, d.answers), [])
  const [first] = data.answers
  assert.ok(first && d.answers[0])
  const known = { ...data, answers: [{ ...first, pr: 7, comment: d.answers[0].comment }] }
  assert.match(seenBefore(known, d.answers).join(), /F01 cite .*issuecomment-2/)
  d.answers[0].keep = 'no'
  assert.deepEqual(seenBefore(known, d.answers), [])
})

test('a PR that fails is named, the others are kept, and accept waits for it', async () => {
  const bad = pr({ number: 8 })
  const wrong = { ...problem, remark: 9 }
  let n = 0
  const ask: AskFn = (q) => reply([++n === 2 ? wrong : problem])(q)
  const d = await draft([pr(), bad], opts(ask))
  assert.deepEqual([d.failed, d.answers.map((a) => a.pr)], [[8], [7]])
  assert.match(d.notes.join(), /#8: not read: AI named remark 9/)
  for (const x of [...d.cases, ...d.answers]) x.keep = 'yes'
  assert.throws(() => accept(data, d), /#8 could not be read/)
  const both = retried(d, await draft([bad], opts(reply([problem]))))
  assert.deepEqual([both.failed, both.through, both.prs], [[], d.through, [7, 8]])
  assert.deepEqual(
    both.answers.map((a) => [a.pr, a.keep]),
    [
      [7, 'yes'],
      [8, '?'],
    ],
  )
  assert.doesNotMatch(both.notes.join(), /not read/)
})

test('only a score on the commit the comment is about counts as its score', () => {
  const at = '2027-01-01T11:00:00Z'
  const remark = (s: string | null) => ({ at, body: '', url: '', sha: s })
  const all = [
    { at: '2027-01-01T09:00:00Z', sha: sha('a'), total: 95 },
    { at: '2027-01-01T10:00:00Z', sha: 'ccccccc', total: 84 },
    { at: '2027-01-01T12:00:00Z', sha: sha('c'), total: 100 },
  ]
  assert.equal(scoreAt(all, remark(sha('a')))?.total, 95)
  assert.equal(scoreAt(all, remark(sha('c')))?.total, 84, 'the 100 came after the comment')
  assert.equal(scoreAt(all, remark(sha('d'))), undefined)
  assert.equal(scoreAt(all, remark(null)), undefined)
})

test('what only the sponsor wanted gets no case', async () => {
  const d = await draft([pr()], opts(reply([{ ...problem, source: 'intent' }])))
  assert.deepEqual([d.cases.length, d.answers[0]?.case], [0, null])
})

test('an approved PR nobody asked to change is drafted as clean', async () => {
  const quiet = pr({ comments: { ...page, nodes: pr().comments.nodes.slice(0, 1) } })
  const d = await draft(
    [quiet],
    opts(() => Promise.reject(new Error('asked with nothing to read'))),
  )
  assert.deepEqual(
    d.cases.map((c) => [c.kind, c.factoryScore]),
    [['clean', 96]],
  )
})

test('a PR with more comments than one read is named in the notes', async () => {
  const d = await draft(
    [pr({ reviewThreads: { pageInfo: { hasNextPage: true }, nodes: [] } })],
    opts(reply([])),
  )
  assert.match(d.notes.join(), /#7: it has more comments/)
})

test('a force push says which commit a comment before it was about', () => {
  const push = {
    createdAt: '2027-01-01T13:00:00Z',
    beforeCommit: { oid: sha('e'), committedDate: '2027-01-01T09:00:00Z' },
    afterCommit: { oid: sha('f') },
  }
  const p = pr({ comments: { ...page, nodes: [] }, timelineItems: { nodes: [push] } })
  assert.equal(headAt(p, '2027-01-01T11:00:00Z'), sha('e'))
  assert.equal(headAt(p, '2027-01-01T11:00:00Z', 'I read it at `abcdef1`'), 'abcdef1')
  assert.equal(headAt(p, '2027-01-01T08:00:00Z'), null, 'it was pushed after the comment')
  assert.equal(headAt(p, '2027-01-01T14:00:00Z'), sha('f'))
  assert.equal(headAt(p, '2027-01-01T16:00:00Z'), sha('d'))
})
