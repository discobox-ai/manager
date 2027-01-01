import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conflict, rebaseLine } from '../src/rules/conflict.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { closedHere, mayWake } from '../src/world.ts'
import { OWNER, box, config, issue, pr, world } from './helpers.ts'

const conflicting = (o: Parameters<typeof pr>[0] = {}) =>
  pr({ number: 70, mergeable: 'CONFLICTING', ...o })

test('a green PR out of draft that conflicts: its own box is woken to rebase; a new rebase worker only when none is left (owner, 2026-12-11)', () => {
  const own = box({ issue: '7', pr: '70', job: 'deliver', ready: '' })
  const woke = conflict.run(world({ boxes: [own], repo: { prs: [conflicting()] } }))[0]
  assert.ok(woke?.kind === 'wakeBox')
  assert.equal(woke.box.id, own.id)
  assert.equal(woke.line, rebaseLine(70, 'main', false))
  assert.equal(woke.gate, 'A PR conflicts with its base')
  // parked on a question: left alone until the owner answers
  const asking = box({ issue: '7', pr: '70', job: 'deliver', 'needs-input': '' })
  assert.deepEqual(conflict.run(world({ boxes: [asking], repo: { prs: [conflicting()] } })), [])
  // no box of its own: a new rebase-pr worker
  const acts = conflict.run(world({ boxes: [], repo: { prs: [conflicting()] } }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
  assert.match(acts[0]?.kind === 'flag' ? acts[0].what : '', /launch a new rebase-pr worker/)
})

test('a rebase worker on the PR is woken to rebase, and left alone while it works', () => {
  const rb = box({ pr: '70', job: 'rebase' })
  const a = conflict.run(world({ boxes: [rb], repo: { prs: [conflicting()] } }))[0]
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.line, rebaseLine(70, 'main', false))
  const working = box({ pr: '70', job: 'rebase' }, { state: 'running', agent: 'working' })
  assert.deepEqual(conflict.run(world({ boxes: [working], repo: { prs: [conflicting()] } })), [])
  // one tagged only with the issue the PR closes counts too
  const byIssue = box({ issue: '7', job: 'rebase' })
  const closes = conflicting({ closes: [{ number: 7, state: 'OPEN', labels: [] }] })
  assert.equal(
    conflict.run(world({ boxes: [byIssue], repo: { prs: [closes] } }))[0]?.kind,
    'wakeBox',
  )
})

test('an ADR PR is not rebased until the owner approves it (owner, 2026-11-20)', () => {
  const b = box({ issue: '7', pr: '70', job: 'adr', ready: '' })
  const adr = conflicting({ files: ['docs/adr/0011-z.md'], changedFiles: 1 })
  assert.deepEqual(conflict.run(world({ boxes: [b], repo: { prs: [adr] } })), [])
  const approved = { ...adr, reviews: { [OWNER]: 'APPROVED' } }
  assert.equal(conflict.run(world({ boxes: [b], repo: { prs: [approved] } }))[0]?.kind, 'wakeBox')
})

test("an ADR PR rebases once its sponsor, the Part-of issue's assignee, approves it (owner, 2026-12-11)", () => {
  const b = box({ issue: '7', pr: '70', job: 'adr', ready: '' })
  const adr = conflicting({ files: ['docs/adr/0012-q.md'], changedFiles: 1, body: 'Part of #7' })
  const sponsored = issue({ number: 7, assignees: ['a-sponsor'] })
  const run = (reviews: Record<string, string>) =>
    conflict.run(world({ boxes: [b], repo: { prs: [{ ...adr, reviews }], issues: [sponsored] } }))
  assert.deepEqual(run({ someone: 'APPROVED' }), [])
  assert.equal(run({ 'a-sponsor': 'APPROVED' })[0]?.kind, 'wakeBox')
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

test('localClosed: a stopped rebase box on Default is not woken; a new rebase-pr worker is flagged (owner, 2026-12-08)', () => {
  const closed = config((c) => (c.workers.localClosed = true))
  const rb = box({ pr: '70', job: 'rebase' })
  const acts = conflict.run(world({ config: closed, boxes: [rb], repo: { prs: [conflicting()] } }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
  assert.match(acts[0]?.kind === 'flag' ? acts[0].what : '', /launch a new rebase-pr worker/)
  // on the overflow pool, or already running here, it is woken as before
  const away = box({ pr: '70', job: 'rebase' }, { pool: 'overflow' })
  assert.equal(
    conflict.run(world({ config: closed, boxes: [away], repo: { prs: [conflicting()] } }))[0]?.kind,
    'wakeBox',
  )
  const up = box(
    { pr: '70', job: 'rebase' },
    { state: 'running', display: 'running', agent: 'idle' },
  )
  assert.equal(
    conflict.run(world({ config: closed, boxes: [up], repo: { prs: [conflicting()] } }))[0]?.kind,
    'wakeBox',
  )
})

test('localClosed: mayWake refuses a stopped Default worker, never a long-lived box', () => {
  const w = world({ config: config((c) => (c.workers.localClosed = true)) })
  assert.equal(mayWake(w, box({ job: 'deliver', issue: '7' })), false)
  assert.equal(mayWake(w, box({ job: 'deliver', issue: '7' }, { pool: 'overflow' })), true)
  assert.equal(mayWake(w, box({ job: 'merge-gate' })), true)
  assert.equal(mayWake(world(), box({ job: 'deliver', issue: '7' })), true)
})

test('localClosed: a stopped local-only job on Default may start under localOnlyMax; a worker never', () => {
  const c = config((x) => (x.workers.localClosed = true))
  const validate = box({ job: 'validate', issue: '3' })
  assert.equal(closedHere(world({ config: c, boxes: [validate] }), validate), false)
  const busy = [
    validate,
    box({ job: 'validate', issue: '4' }, { state: 'running', display: 'running' }),
    box({ job: 'main-install' }, { state: 'running', display: 'running' }),
    box({ job: 'merge-queue' }, { state: 'running', display: 'running' }),
  ]
  assert.equal(closedHere(world({ config: c, boxes: busy }), validate), true)
  const worker = box({ job: 'deliver', issue: '7' })
  assert.equal(closedHere(world({ config: c, boxes: [worker] }), worker), true)
})

test('mayWake: a box tagged held is never woken by a rule (2026-12-31)', () => {
  const w = world({ boxes: [] })
  assert.equal(mayWake(w, box({ issue: '5', job: 'deliver' })), true)
  assert.equal(mayWake(w, box({ issue: '5', job: 'deliver', held: 'owner' })), false)
})
