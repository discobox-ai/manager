import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describe } from '../src/plan.ts'
import { staleInProgress } from '../src/rules/stale-in-progress.ts'
import { box, issue, pr, world } from './helpers.ts'

const lines = (w: ReturnType<typeof world>) => staleInProgress.run(w).map((a) => describe(a))

test('in progress with no live box: orphan, for the loop (never relabelled here)', () => {
  const w = world({ repo: { issues: [issue({ number: 3, labels: ['status/in-progress'] })] } })
  const acts = staleInProgress.run(w)
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
  assert.match(describe(acts[0]!), /app#3: in progress with no box ever/)
})

test('an archived box does not hold an issue', () => {
  const w = world({
    boxes: [box({ issue: '3', job: 'deliver' }, { state: 'archived' })],
    repo: { issues: [issue({ number: 3, labels: ['status/in-progress'] })] },
  })
  assert.match(lines(w)[0] ?? '', /only an archived box/)
})

test('in progress and also blocked or waiting on the owner: not an orphan', () => {
  const w = world({
    repo: { issues: [issue({ number: 3, labels: ['status/in-progress', 'status/blocked'] })] },
  })
  assert.deepEqual(lines(w), [])
})

test('a live box holds it: nothing', () => {
  const w = world({
    boxes: [box({ issue: '3', job: 'deliver', ready: '' })],
    repo: { issues: [issue({ number: 3, labels: ['status/in-progress'] })] },
  })
  assert.deepEqual(lines(w), [])
})

test('untriaged and ready-idle', () => {
  const w = world({
    repo: { issues: [issue({ number: 1 }), issue({ number: 2, labels: ['status/ready'] })] },
  })
  const l = lines(w)
  assert.equal(l.length, 2)
  assert.match(l[0] ?? '', /app#2: ready, no box/)
  assert.match(l[1] ?? '', /app#1: untriaged/)
})

test("unanswered: the newest comment isn't the bot's (owner, 2026-11-25), unless waiting-external", () => {
  const spoke = { author: 'the-owner', at: '2026-11-29T10:00:00Z' }
  const w = world({
    boxes: [
      box({ issue: '1', job: 'deliver', ready: '' }),
      box({ issue: '2', job: 'deliver', ready: '' }),
    ],
    repo: {
      issues: [
        issue({ number: 1, labels: ['status/in-progress'], comments: [spoke] }),
        issue({ number: 2, labels: ['status/waiting-external'], comments: [spoke] }),
      ],
    },
  })
  const l = lines(w)
  assert.equal(l.length, 1)
  assert.match(l[0] ?? '', /app#1: unanswered: the-owner/)
})

test('asleep mid-job: stopped, no state tag, no open PR, not held, not parked', () => {
  const asleep = box({ issue: '1', job: 'deliver' })
  const tagged = box({ issue: '2', job: 'deliver', blocked: '' })
  const held = box({ issue: '3', job: 'deliver', held: '' })
  const withPr = box({ issue: '4', job: 'deliver', pr: '40' })
  const parked = box({ issue: '5', job: 'deliver' })
  const longLived = box({ issue: '6', job: 'pr-check' })
  const w = world({
    boxes: [asleep, tagged, held, withPr, parked, longLived],
    parked: new Set([parked.id]),
    repo: {
      prs: [pr({ number: 40 })],
      issues: [1, 2, 3, 4, 5, 6].map((n) => issue({ number: n, labels: ['status/in-progress'] })),
    },
  })
  const l = lines(w)
  assert.equal(l.length, 1)
  assert.match(l[0] ?? '', new RegExp(`${asleep.id}: asleep mid-job`))
})

test('a tracking issue, ready or untriaged, is no "no box" line: no worker is started for it', () => {
  const w = world({
    repo: {
      issues: [
        issue({ number: 80, labels: ['tracking'] }),
        issue({ number: 81, labels: ['tracking', 'status/ready'] }),
        issue({ number: 82, labels: ['status/ready'] }),
      ],
    },
  })
  const got = lines(w)
  assert.equal(got.length, 1)
  assert.match(got[0] ?? '', /app#82: ready, no box/)
})

test("an untriaged issue whose verdict waits to be applied is the triage-verdict rule's", () => {
  const w = world({
    repo: {
      issues: [
        issue({
          number: 83,
          verdict: {
            author: 'the-bot',
            at: '2026-11-29T10:00:00Z',
            editedAt: '',
            body: '**Triage:** type/bug',
          },
        }),
      ],
    },
  })
  assert.deepEqual(lines(w), [])
})
