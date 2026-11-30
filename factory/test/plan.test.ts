import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GATES } from '../src/gates.ts'
import type { Action, BoxRef } from '../src/plan.ts'
import { dedupe, describe, executeAll } from '../src/plan.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { FakeDiscobox, FakeGitHub } from './helpers.ts'

const ref = (id: string): BoxRef => ({
  id,
  job: 'deliver',
  repo: 'example-org/app',
  issue: '5',
  pr: '9',
})
const wake = (id: string, line: string, once?: string): Action => ({
  kind: 'wakeBox',
  rule: 'r',
  box: ref(id),
  line,
  once,
  why: 'w',
  gate: GATES.sleepingEvent,
})

test('one line per action: what, why and the gates row', () => {
  const a: Action = {
    kind: 'label',
    rule: 'pr-in-review',
    target: { type: 'pr', repo: 'example-org/app', number: 3, state: 'OPEN' },
    add: ['status/in-review'],
    remove: [],
    why: 'green',
    gate: GATES.implPrGreen,
  }
  assert.equal(
    describe(a),
    'pr-in-review: label PR app#3 +status/in-review  (green; gates: An implementation PR is green, with no conflict)',
  )
  assert.match(
    describe(wake('sbx_a', 'go')),
    /^r: wake discobox:\/\/\/sbx_a \(deliver app#5\): "go"/,
  )
})

test('one wake per box, the first; none for a box being retired; the same act once', () => {
  const retire: Action = {
    kind: 'retireBox',
    rule: 'f',
    box: ref('sbx_b'),
    why: '',
    gate: GATES.finished,
  }
  const close: Action = {
    kind: 'closeIssue',
    rule: 'f',
    repo: 'example-org/app',
    number: 5,
    reason: 'completed',
    comment: 'Delivered in #9.',
    why: 'x',
    gate: GATES.prMerges,
  }
  const out = dedupe([
    wake('sbx_a', 'first'),
    wake('sbx_a', 'second'),
    wake('sbx_b', 'x'),
    retire,
    close,
    { ...close, why: 'y' },
  ])
  assert.deepEqual(
    out.map((a) => (a.kind === 'wakeBox' ? a.line : a.kind)),
    ['first', 'retireBox', 'closeIssue'],
  )
})

test('execute: a failure is recorded and the rest carry on', async () => {
  const gh = new FakeGitHub(new Map(), ['addLabels'])
  const dbx = new FakeDiscobox()
  const wakes = new MemoryWakeLog()
  const acts: Action[] = [
    {
      kind: 'label',
      rule: 'r',
      target: { type: 'issue', repo: 'example-org/app', number: 1 },
      add: ['status/needs-input'],
      remove: ['status/in-progress'],
      why: '',
      gate: GATES.question,
    },
    {
      kind: 'closeIssue',
      rule: 'r',
      repo: 'example-org/app',
      number: 2,
      reason: 'completed',
      comment: 'Delivered in #9.',
      why: '',
      gate: GATES.prMerges,
    },
    { kind: 'retireBox', rule: 'r', box: ref('sbx_c'), why: '', gate: GATES.finished },
    wake('sbx_d', 'carry on', 'k1'),
    { kind: 'flag', rule: 'r', subject: 's', what: 'w', why: '', gate: GATES.finished },
  ]
  const failures = await executeAll(acts, {
    gh,
    dbx,
    wakes,
    gapMs: 0,
    wakeTiming: { pollMs: 1, tries: 2 },
  })
  assert.equal(failures.length, 1)
  assert.match(failures[0]?.error ?? '', /403/)
  assert.deepEqual(gh.calls, [
    ['addLabels', 'example-org/app', 1, ['status/needs-input']],
    // Comment first, then close (github skill, Closing).
    ['comment', 'example-org/app', 2, 'Delivered in #9.'],
    ['closeIssue', 'example-org/app', 2, 'completed'],
  ])
  assert.deepEqual(dbx.calls, [
    ['rm', 'sbx_c'],
    ['start', 'sbx_d'],
    ['send', 'sbx_d', 'carry on'],
    ['sendKey', 'sbx_d', 'Enter'],
  ])
  assert.ok(wakes.has('k1'), 'a one-shot wake is recorded once it is sent')
})

test('the heartbeat never executes a launch: it fails loudly, pointing at factory launch', async () => {
  const failures = await executeAll(
    [
      {
        kind: 'launch',
        rule: 'r',
        job: 'deliver',
        repo: 'example-org/app',
        issue: 1,
        why: '',
        gate: GATES.readySlot,
      },
    ],
    { gh: new FakeGitHub(), dbx: new FakeDiscobox(), wakes: new MemoryWakeLog() },
  )
  assert.match(failures[0]?.error ?? '', /factory launch/)
})
