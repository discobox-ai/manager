import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT, check, loadDataset } from '../src/dataset.ts'
import { GRADERS, promptFor } from '../src/graders.ts'
import { summarize } from '../src/report.ts'
import { readRun } from '../src/run.ts'
import { aCase, anAnswer, data } from './helpers.ts'

test('the saved dataset is valid', () => {
  const d = loadDataset()
  assert.ok(d.cases.length >= 12)
  assert.ok(d.answers.length >= 33)
})

test('the saved baselines fit the dataset and are fully marked', () => {
  const d = loadDataset()
  for (const f of readdirSync(join(ROOT, 'baseline'))) {
    const r = readRun(join(ROOT, 'baseline', f))
    for (const a of r.attempts)
      assert.ok(
        d.cases.some((c) => c.id === a.case),
        `${f}: ${a.case}`,
      )
    assert.deepEqual(summarize(d, r).unmarked, [], f)
  }
})

test('the review baselines give the numbers in the README', () => {
  const read = (f: string) => summarize(loadDataset(), readRun(join(ROOT, 'baseline', f)))
  const now = read('review.json')
  assert.deepEqual(
    [now.known, now.found, now.partly, now.dismissed, now.missed.length],
    [18, ['F03', 'F13', 'F15', 'F31'], ['F12', 'F27'], ['F07'], 11],
  )
  assert.deepEqual(
    [now.stopped, now.passedClean, now.hits],
    [
      [3, 14],
      [8, 10],
      [5, 36],
    ],
  )
  const first = read('first-review.json')
  assert.deepEqual(
    [first.found.length, first.partly.length, first.dismissed.length, first.missed.length],
    [7, 1, 2, 8],
  )
  const process = read('process.json')
  assert.deepEqual([process.known, process.found, process.dismissed.length], [5, [], 2])
})

test("each grader's rules and prompt are there, and the rules reach the prompt", () => {
  for (const g of Object.values(GRADERS)) {
    const { text } = promptFor(g)
    if (!g.rules) continue
    assert.ok(existsSync(join(ROOT, '../..', g.rules)))
    assert.ok(text.includes(`<rules file="${g.rules}">\n---\nname: `))
  }
})

test('a prompt gives away no answer', () => {
  const d = loadDataset()
  for (const g of Object.values(GRADERS)) {
    const { text } = promptFor(g)
    for (const a of d.answers) assert.ok(!text.includes(a.summary), `${g.name}: ${a.id}`)
  }
})

test('check finds each kind of mistake', () => {
  assert.deepEqual(check(data), [])
  const wrong = (cases: object, answers: object[] = []) =>
    check({
      cases: [aCase(1, cases)],
      answers: [anAnswer('F01', 1), ...(answers as never[])],
    }).join()
  assert.match(wrong({ sha: 'abc' }), /not a full commit SHA/)
  assert.match(wrong({ kind: 'clean' }), /is marked clean/)
  assert.match(wrong({}, [anAnswer('F01', 1)]), /F01 is there twice/)
  assert.match(wrong({}, [anAnswer('F02', 9)]), /there is no case/)
  assert.match(wrong({}, [anAnswer('F02', 1, { comment: 'https://example.com' })]), /not on PR 1/)
  assert.match(check({ cases: [aCase(1)], answers: [] }).join(), /marked known but has no answer/)
})
