import assert from 'node:assert/strict'
import { test } from 'node:test'
import { approvedLine, designApproved } from '../src/rules/design-approved.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { box, pr, world } from './helpers.ts'

const fastTrack = (o: Parameters<typeof pr>[0] = {}) =>
  pr({
    number: 50,
    labels: ['design-approved'],
    closes: [{ number: 5, state: 'OPEN', labels: ['adr-fast-track'] }],
    headCommittedAt: '2026-11-29T08:00:00Z',
    labelEvents: [{ label: 'design-approved', at: '2026-11-29T10:00:00Z' }],
    ...o,
  })

test('design-approved after the head, box asleep: wake it to mark the ADR Accepted', () => {
  const b = box({ issue: '5', pr: '50', job: 'deliver', ready: '' })
  const acts = designApproved.run(world({ boxes: [b], repo: { prs: [fastTrack()] } }))
  assert.equal(acts.length, 1)
  const a = acts[0]
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.line, approvedLine(50))
  assert.equal(a.once, 'design-approved:example-org/app#50@2026-11-29T10:00:00Z')
  assert.equal(a.gate, 'The owner adds `design-approved` to a fast-track PR')
})

test('already woken: a push after the label (GitHub shows it), or the wake log has it', () => {
  const b = box({ issue: '5', pr: '50', job: 'deliver', ready: '' })
  const pushed = fastTrack({ headCommittedAt: '2026-11-29T10:30:00Z' })
  assert.deepEqual(designApproved.run(world({ boxes: [b], repo: { prs: [pushed] } })), [])
  const wakes = new MemoryWakeLog(['design-approved:example-org/app#50@2026-11-29T10:00:00Z'])
  assert.deepEqual(
    designApproved.run(world({ wakes, boxes: [b], repo: { prs: [fastTrack()] } })),
    [],
  )
})

test('not fast-track, no label, or the agent working: nothing', () => {
  const b = box({ issue: '5', pr: '50', job: 'deliver', ready: '' })
  assert.deepEqual(
    designApproved.run(world({ boxes: [b], repo: { prs: [fastTrack({ closes: [] })] } })),
    [],
  )
  assert.deepEqual(
    designApproved.run(world({ boxes: [b], repo: { prs: [fastTrack({ labels: [] })] } })),
    [],
  )
  const busy = box({ issue: '5', pr: '50', job: 'deliver' }, { state: 'running', agent: 'working' })
  assert.deepEqual(designApproved.run(world({ boxes: [busy], repo: { prs: [fastTrack()] } })), [])
})

test('no box holds the PR: the loop is told to launch one', () => {
  const acts = designApproved.run(world({ repo: { prs: [fastTrack()] } }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test("the owner's approval of a fast-track PR adds design-approved", () => {
  const w = world({ repo: { prs: [fastTrack({ labels: [], labelEvents: [], reviews: {} })] } })
  const owner = w.config.owner
  assert.deepEqual(designApproved.run(w), [])
  const approved = fastTrack({ labels: [], labelEvents: [], reviews: { [owner]: 'APPROVED' } })
  const [a] = designApproved.run(world({ repo: { prs: [approved] } }))
  assert.ok(a?.kind === 'label')
  assert.deepEqual(a.add, ['design-approved'])
  const other = pr({ number: 51, reviews: { [owner]: 'APPROVED' } })
  assert.deepEqual(designApproved.run(world({ repo: { prs: [other] } })), [])
})
