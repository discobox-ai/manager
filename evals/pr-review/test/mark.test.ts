import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AskFn } from '../src/claude.ts'
import { confirm, markRun } from '../src/mark.ts'
import { compare, report, summarize, unfair } from '../src/report.ts'
import type { Run } from '../src/run.ts'
import { aRun, data, result } from './helpers.ts'

const reply =
  (marks: object[]): AskFn =>
  () =>
    Promise.resolve({ value: { marks }, models: [], costUsd: 0, seconds: 0 })
const found = { id: 'F01', verdict: 'found', findings: [2], why: 'same' }
const missed = { id: 'F02', verdict: 'missed', findings: [], why: 'absent' }
const opts = (ask: AskFn) => ({ ask, model: 'opus', concurrency: 1, log: () => {} })
const marked = (r: Run = aRun()): Promise<Run> => markRun(data, r, opts(reply([found, missed])))

test('AI marks only what the grader could know, and the rest of its findings are left unchecked', async () => {
  const r = await marked()
  assert.deepEqual(Object.keys(r.marks), ['1-aaaaaaa.1:F01', '1-aaaaaaa.1:F02'])
  const s = summarize(data, r)
  assert.equal(s.known, 2)
  assert.deepEqual([s.found, s.missed], [['F01'], ['F02']])
  assert.deepEqual(s.extra.unchecked, ['1-aaaaaaa.1:x1', '2-aaaaaaa.1:x1'])
  assert.deepEqual(
    [s.stopped, s.passedClean],
    [
      [1, 1],
      [1, 1],
    ],
  )
})

test('a reply that skips a problem or names no real finding is refused', async () => {
  await assert.rejects(markRun(data, aRun(), opts(reply([found]))), /F02 was marked 0 times/)
  await assert.rejects(
    markRun(data, aRun(), opts(reply([{ ...found, findings: [9] }, missed]))),
    /not there/,
  )
  await assert.rejects(
    markRun(data, aRun(), opts(reply([{ ...found, findings: [] }, missed]))),
    /names no finding/,
  )
})

test('no findings means missed, with no question asked', async () => {
  const r = aRun({
    attempts: [{ id: '1-aaaaaaa.1', case: '1-aaaaaaa', effort: 'medium', result: result(100) }],
  })
  const never: AskFn = () => Promise.reject(new Error('asked'))
  assert.deepEqual(summarize(data, await markRun(data, r, opts(never))).missed, ['F01', 'F02'])
})

test("a person's mark stands, and marking again never replaces it", async () => {
  const r = confirm(data, await marked(), ['1-aaaaaaa.1:F01=missed', '2-aaaaaaa.1:x1=real'])
  assert.equal(r.marks['1-aaaaaaa.1:F01']?.by, 'person')
  const again = await markRun(
    data,
    r,
    opts(() => Promise.reject(new Error('asked'))),
  )
  assert.deepEqual(again.marks, r.marks)
  const s = summarize(data, r)
  assert.deepEqual(s.missed, ['F01', 'F02'])
  assert.deepEqual(s.extra.real, ['2-aaaaaaa.1:x1'])
  assert.equal(summarize(data, confirm(data, r, ['--ai'])).aiMarks, 0)
})

test('confirm refuses what the run does not have', async () => {
  const r = await marked()
  for (const bad of [
    '1-aaaaaaa.1:F03=found',
    '1-aaaaaaa.1:x9=real',
    'nope:F01=found',
    '1-aaaaaaa.1:F01=real',
    '1-aaaaaaa.1:x1=found',
  ])
    assert.throws(() => confirm(data, r, [bad]), Error, bad)
})

test('a problem found once in two readings counts as found, and as unsteady', async () => {
  const a = aRun().attempts[0] as Run['attempts'][number]
  const r = aRun({
    attempts: [a, { ...a, id: '1-aaaaaaa.2' }],
    marks: {
      '1-aaaaaaa.1:F01': { verdict: 'found', by: 'ai', findings: [1] },
      '1-aaaaaaa.2:F01': { verdict: 'missed', by: 'ai' },
    },
  })
  const s = summarize(data, r)
  assert.deepEqual([s.found, s.unsteady, s.unmarked], [['F01'], ['F01'], ['F02']])
})

test('compare says what changed, and when it is not fair', async () => {
  const before = await markRun(
    data,
    aRun(),
    opts(reply([{ ...found, verdict: 'missed', findings: [] }, missed])),
  )
  const after = { ...(await marked()), promptSha256: 'two' }
  const text = compare(data, before, after)
  assert.match(text, /\| Known problems found \| 0 of 2 \| 1 of 2 \|/)
  assert.match(text, /\| Known problems found per reading \| 0 of 2 \(0%\) \| 1 of 2 \(50%\) \|/)
  assert.match(text, /\| Known problems partly found \| 0 \| 0 \|/)
  assert.match(text, /\| False alarms \| not checked \| not checked \|/)
  assert.match(text, /A small change may be chance/)
  assert.match(text, /Newly found: F01/)
  assert.doesNotMatch(text, /Not a fair comparison/)
  assert.match(compare(data, before, before), /same rules, so any difference is chance/)
  assert.equal(unfair(before, { ...after, model: 'sonnet' }).length, 1)
  assert.equal(unfair(before, { ...after, attempts: after.attempts.slice(1) }).length, 1)
})

test('compare counts false alarms only among the findings a person checked', async () => {
  const before = await marked()
  const after = confirm(data, before, ['1-aaaaaaa.1:x1=real', '2-aaaaaaa.1:x1=false-alarm'])
  assert.match(compare(data, before, after), /\| False alarms \| not checked \| 1 of 2 checked \|/)
})

test('two runs are not comparable when different models answered, or nobody recorded which', () => {
  const answeredBy = (models?: string[]): Run =>
    aRun({
      attempts: aRun().attempts.map(({ models: _models, ...a }) => (models ? { ...a, models } : a)),
    })
  assert.deepEqual(unfair(answeredBy(['m']), answeredBy(['m'])), [])
  assert.match(
    unfair(answeredBy(['m']), answeredBy(['n'])).join(),
    /different models answered, m and n/,
  )
  assert.match(unfair(answeredBy(['m']), answeredBy()).join(), /did not record which model/)
})

test('the report names failures and unconfirmed marks', async () => {
  const r = await marked()
  r.attempts.push({ id: '2-aaaaaaa.2', case: '2-aaaaaaa', effort: 'medium', error: 'boom' })
  const text = report(data, r)
  assert.match(text, /Failed, and not counted: 2-aaaaaaa.2/)
  assert.match(text, /2 marks are AI's/)
})

test('a problem the grader noticed and set aside is dismissed, not missed', async () => {
  const seen = { id: 'F01', verdict: 'dismissed', findings: [], why: 'set aside' }
  let input = ''
  const ask: AskFn = (a) => {
    input = a.prompt
    return Promise.resolve({ value: { marks: [seen, missed] }, models: [], costUsd: 0, seconds: 0 })
  }
  const quiet = { ...result(95), setAside: ['a.go:1: the empty list fails, but rarely'] }
  const r = await markRun(
    data,
    aRun({
      attempts: [{ id: '1-aaaaaaa.1', case: '1-aaaaaaa', effort: 'medium', result: quiet }],
    }),
    opts(ask),
  )
  assert.match(input, /the empty list fails, but rarely/)
  const s = summarize(data, r)
  assert.deepEqual([s.found, s.dismissed, s.missed, s.hits], [[], ['F01'], ['F02'], [0, 2]])
})
