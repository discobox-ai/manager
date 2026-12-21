import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Lookup } from '../src/github.ts'
import { describe } from '../src/plan.ts'
import { finished } from '../src/rules/finished.ts'
import { APP, box, issue, pr, world } from './helpers.ts'

const merged = (n: number, body = ''): [number, Lookup] => [
  n,
  { kind: 'pr', number: n, state: 'MERGED', body },
]
const closedIssue = (n: number): [number, Lookup] => [
  n,
  { kind: 'issue', number: n, state: 'CLOSED' },
]

test('a merged PR with its issue closed: retire the box, as it sleeps', () => {
  const b = box({ issue: '5', pr: '9', job: 'deliver' })
  const acts = finished.run(
    world({ boxes: [b], repo: { lookups: new Map([merged(9), closedIssue(5)]) } }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['retireBox'],
  )
  assert.equal(acts[0]?.gate, 'A PR merges')
})

test('a PR merged without closing its issue: close it naming the PR, then retire', () => {
  const b = box({ issue: '5', pr: '9', job: 'deliver' })
  const acts = finished.run(
    world({
      boxes: [b],
      repo: { issues: [issue({ number: 5 })], lookups: new Map([merged(9, 'Fixes the thing')]) },
    }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['closeIssue', 'retireBox'],
  )
  const close = acts[0]
  assert.ok(close?.kind === 'closeIssue')
  assert.equal(close.comment, 'Delivered in #9.')
  assert.equal(close.reason, 'completed')
})

test('two PRs for one issue: the pr tag points at a merged PR while another is open: tell, not retire', () => {
  // 2026-11-18: a stale pr tag archived a worker mid-rebase.
  const b = box({ issue: '5', pr: '9', job: 'deliver' })
  const second = pr({
    number: 12,
    body: 'Closes #5',
    closes: [{ number: 5, state: 'OPEN', labels: [] }],
  })
  const acts = finished.run(
    world({
      boxes: [b],
      repo: { prs: [second], issues: [issue({ number: 5 })], lookups: new Map([merged(9)]) },
    }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
  assert.match(describe(acts[0]!), /retag it pr=12/)
})

test('a partial PR ("Part of #N") merged with nothing else open: tell, not close', () => {
  const b = box({ issue: '5', pr: '9', job: 'deliver' })
  const acts = finished.run(
    world({
      boxes: [b],
      repo: { issues: [issue({ number: 5 })], lookups: new Map([merged(9, 'Part of #5')]) },
    }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('a PR closed unmerged: retire, the issue stays open', () => {
  const b = box({ issue: '5', pr: '9', job: 'deliver' })
  const acts = finished.run(
    world({
      boxes: [b],
      repo: {
        issues: [issue({ number: 5 })],
        lookups: new Map([[9, { kind: 'pr', number: 9, state: 'CLOSED', body: '' }]]),
      },
    }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['retireBox'],
  )
})

test('no PR and its issue closed: retire (a box with no pr tag is read too)', () => {
  const b = box({ issue: '5', job: 'triage' })
  const acts = finished.run(world({ boxes: [b], repo: { lookups: new Map([closedIssue(5)]) } }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['retireBox'],
  )
})

test('an open PR keeps its box even when the issue closed: tell', () => {
  const b = box({ issue: '5', pr: '9', job: 'deliver' })
  const acts = finished.run(
    world({ boxes: [b], repo: { prs: [pr({ number: 9 })], lookups: new Map([closedIssue(5)]) } }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('never: long-lived boxes, the owner’s boxes, the manager, archived boxes', () => {
  const look = new Map([merged(9), closedIssue(5)])
  const boxes = [
    box({ issue: '5', pr: '9', job: 'pr-check' }),
    box({ issue: '5', pr: '9', job: 'norm' }),
    box({ issue: '5', pr: '9', job: 'adhoc' }),
    box({ issue: '5', pr: '9', job: 'prototype' }),
    box({ issue: '5', pr: '9', manager: '' }),
    box({ issue: '5', pr: '9', job: 'deliver' }, { state: 'archived' }),
  ]
  assert.deepEqual(finished.run(world({ boxes, repo: { lookups: look } })), [])
})

test('a box whose agent is working right now is not archived under it', () => {
  const b = box({ issue: '5', pr: '9', job: 'deliver' }, { state: 'running', agent: 'working' })
  const acts = finished.run(
    world({ boxes: [b], repo: { lookups: new Map([merged(9), closedIssue(5)]) } }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('a box in a repository not watched (or not read) is left alone', () => {
  const b = box({ repo: 'other/repo', issue: '5', pr: '9', job: 'deliver' })
  assert.deepEqual(finished.run(world({ boxes: [b] })), [])
  assert.equal(APP, 'example-org/app')
})

test('a triage box stays while its issue is open and goes when it closes (owner, 2026-12-21)', () => {
  const b = box({ issue: '5', job: 'triage' })
  const open = finished.run(world({ boxes: [b], repo: { issues: [issue({ number: 5 })] } }))
  assert.deepEqual(open, [])
  const closed = finished.run(world({ boxes: [b], repo: { lookups: new Map([closedIssue(5)]) } }))
  assert.deepEqual(
    closed.map((a) => a.kind),
    ['retireBox'],
  )
})
