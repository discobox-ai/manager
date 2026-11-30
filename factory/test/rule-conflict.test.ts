import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conflict, rebaseLine } from '../src/rules/conflict.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { OWNER, box, pr, world } from './helpers.ts'

const conflicting = (o: Parameters<typeof pr>[0] = {}) =>
  pr({ number: 70, mergeable: 'CONFLICTING', ...o })

test('a green PR out of draft that conflicts: wake its worker to rebase at once', () => {
  const b = box({ issue: '7', pr: '70', job: 'deliver', ready: '' })
  const acts = conflict.run(world({ boxes: [b], repo: { prs: [conflicting()] } }))
  const a = acts[0]
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.line, rebaseLine(70, 'main', false))
  assert.equal(a.gate, 'A PR conflicts with its base')
})

test('a box waiting on a question is still woken, told its question stays parked (PR 1102)', () => {
  const b = box({ issue: '7', pr: '70', job: 'deliver', 'needs-input': '' })
  const a = conflict.run(world({ boxes: [b], repo: { prs: [conflicting()] } }))[0]
  assert.ok(a?.kind === 'wakeBox')
  assert.match(a.line, /question stays parked/)
})

test('an ADR PR is not rebased until the owner approves it (owner, 2026-11-20)', () => {
  const b = box({ issue: '7', pr: '70', job: 'adr', ready: '' })
  const adr = conflicting({ files: ['docs/adr/0011-z.md'], changedFiles: 1 })
  assert.deepEqual(conflict.run(world({ boxes: [b], repo: { prs: [adr] } })), [])
  const approved = { ...adr, reviews: { [OWNER]: 'APPROVED' } }
  assert.equal(conflict.run(world({ boxes: [b], repo: { prs: [approved] } }))[0]?.kind, 'wakeBox')
})

test('not: a draft, not green yet, paused, someone else’s PR, no conflict', () => {
  const b = box({ issue: '7', pr: '70', job: 'deliver' })
  for (const p of [
    conflicting({ isDraft: true }),
    conflicting({ ci: 'PENDING' }),
    conflicting({ ci: 'FAILURE' }),
    conflicting({ labels: ['status/paused'] }),
    conflicting({ author: 'a-contributor' }),
    pr({ number: 70 }),
  ]) {
    assert.deepEqual(conflict.run(world({ boxes: [b], repo: { prs: [p] } })), [])
  }
})

test('one rebase per PR per base: the wake log keys on the head and the base head', () => {
  const b = box({ issue: '7', pr: '70', job: 'deliver' })
  const p = conflicting()
  const wakes = new MemoryWakeLog([`conflict:example-org/app#70@${p.headOid}:base000`])
  assert.deepEqual(conflict.run(world({ wakes, boxes: [b], repo: { prs: [p] } })), [])
  // main moved: a new base, a new rebase.
  assert.equal(
    conflict.run(world({ wakes, boxes: [b], repo: { prs: [p], baseHead: 'base001' } })).length,
    1,
  )
})

test('a box gone: the loop is told to launch a rebase-pr worker', () => {
  assert.deepEqual(
    conflict.run(world({ repo: { prs: [conflicting()] } })).map((a) => a.kind),
    ['flag'],
  )
})
