import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nudge, stuckDrafts } from '../src/rules/stuck-drafts.ts'
import { box, config, pr, world } from './helpers.ts'

const draft = (o: Parameters<typeof pr>[0] = {}) => pr({ number: 20, isDraft: true, ...o })

test('a finished draft whose box is stopped: wake it with the CI-done nudge (2026-11-15)', () => {
  const b = box({ issue: '10', pr: '20', job: 'deliver' })
  const acts = stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft()] } }))
  assert.equal(acts.length, 1)
  const a = acts[0]
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.line, nudge(20))
  assert.equal(a.box.id, b.id)
})

test('failed checks count as finished too (the nudge says fix anything red)', () => {
  const b = box({ issue: '10', pr: '20', job: 'deliver' })
  assert.equal(
    stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft({ ci: 'FAILURE' })] } })).length,
    1,
  )
})

test('a running box idle at its prompt is as stuck as a stopped one (2026-11-18)', () => {
  const b = box({ issue: '10', pr: '20', job: 'deliver' }, { state: 'running', agent: 'idle' })
  assert.equal(stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft()] } }))[0]?.kind, 'wakeBox')
})

test('not stuck: checks pending, out of draft, the agent working, the box starting', () => {
  const b = box({ issue: '10', pr: '20', job: 'deliver' })
  assert.deepEqual(
    stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft({ ci: 'PENDING' })] } })),
    [],
  )
  assert.deepEqual(
    stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft({ ci: 'NONE' })] } })),
    [],
  )
  assert.deepEqual(
    stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft({ isDraft: false })] } })),
    [],
  )
  const busy = box(
    { issue: '10', pr: '20', job: 'deliver' },
    { state: 'running', agent: 'working' },
  )
  assert.deepEqual(stuckDrafts.run(world({ boxes: [busy], repo: { prs: [draft()] } })), [])
  const starting = box({ issue: '10', pr: '20', job: 'deliver' }, { state: 'starting' })
  assert.deepEqual(stuckDrafts.run(world({ boxes: [starting], repo: { prs: [draft()] } })), [])
})

test('a held draft is never woken; after 2 hours still, the loop is told (2026-11-18, PR 1352)', () => {
  const b = box({ issue: '10', pr: '20', job: 'deliver', blocked: '' })
  const fresh = draft({ updatedAt: '2026-11-29T11:00:00Z' })
  assert.deepEqual(stuckDrafts.run(world({ boxes: [b], repo: { prs: [fresh] } })), [])
  const stale = draft({ updatedAt: '2026-11-29T09:00:00Z' })
  const acts = stuckDrafts.run(world({ boxes: [b], repo: { prs: [stale] } }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('a blocked draft whose blocking comment names an open PR stays quiet (2026-12-11, #2381)', () => {
  const b = box({ issue: '10', pr: '20', job: 'deliver', blocked: '' })
  const note = { author: 'bot', at: '2026-11-29T08:00:00Z', body: 'Still blocked on #21.' }
  const stale = draft({ updatedAt: '2026-11-29T09:00:00Z', comments: [note] })
  const other = draft({ number: 21, isDraft: false })
  assert.deepEqual(stuckDrafts.run(world({ boxes: [b], repo: { prs: [stale, other] } })), [])
  // Once #21 is gone (merged), it's the loop's to read again.
  assert.equal(stuckDrafts.run(world({ boxes: [b], repo: { prs: [stale] } }))[0]?.kind, 'flag')
})

test('a box with a dialog open, or in error, is not typed into: flagged', () => {
  const dialog = box(
    { issue: '10', pr: '20', job: 'deliver' },
    { state: 'running', agent: 'blocked' },
  )
  const failed = box({ issue: '10', pr: '20', job: 'deliver' }, { display: 'error' })
  for (const b of [dialog, failed]) {
    assert.deepEqual(
      stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft()] } })).map((a) => a.kind),
      ['flag'],
    )
  }
})

test('while paused, only a pausedExcept issue’s box is woken; while stopped, none', () => {
  const inSet = box({ issue: '10', pr: '20', job: 'deliver' })
  const outSet = box({ issue: '11', pr: '21', job: 'deliver' })
  const prs = [draft(), draft({ number: 21 })]
  const paused = config((c) => {
    c.workers.paused = true
    c.workers.pausedExcept = [10]
  })
  const acts = stuckDrafts.run(world({ config: paused, boxes: [inSet, outSet], repo: { prs } }))
  assert.deepEqual(
    acts.map((a) => (a.kind === 'wakeBox' ? a.box.id : a.kind)),
    [inSet.id],
  )
  const stopped = config((c) => {
    c.workers.stopped = true
  })
  assert.deepEqual(stuckDrafts.run(world({ config: stopped, boxes: [inSet], repo: { prs } })), [])
})

test("never the owner's own box", () => {
  const b = box({ pr: '20', job: 'adhoc' })
  assert.deepEqual(stuckDrafts.run(world({ boxes: [b], repo: { prs: [draft()] } })), [])
})

test('a draft waiting on an outside party is left alone: no wake, no held check (2026-12-04)', () => {
  const free = box({ issue: '10', pr: '20', job: 'community' })
  const held = box({ issue: '10', pr: '20', job: 'community', blocked: '' })
  const waiting = draft({ labels: ['status/waiting-external'], updatedAt: '2026-11-01T00:00:00Z' })
  for (const b of [free, held])
    assert.deepEqual(stuckDrafts.run(world({ boxes: [b], repo: { prs: [waiting] } })), [])
})

test("a contributor's draft is never nudged, even with its community reviewer idle (2026-12-08, PR #2163)", () => {
  const reviewer = box({ issue: '10', pr: '20', job: 'community' })
  const theirs = draft({ author: 'a-contributor', updatedAt: '2026-11-01T00:00:00Z' })
  assert.deepEqual(stuckDrafts.run(world({ boxes: [reviewer], repo: { prs: [theirs] } })), [])
})

test('a draft waiting on the owner (needs-input) is neither woken nor flagged, however long (2026-12-08, PR #2179)', () => {
  const b = box({ issue: '10', pr: '20', job: 'deliver', 'needs-input': '' })
  const stale = draft({ updatedAt: '2026-11-01T00:00:00Z' })
  assert.deepEqual(stuckDrafts.run(world({ boxes: [b], repo: { prs: [stale] } })), [])
})
