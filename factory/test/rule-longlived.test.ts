import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REARM, longlived, normAsleep, startActions } from '../src/rules/longlived.ts'
import { box, config, world } from './helpers.ts'

const at = (h: number) => new Date(`2026-11-29T${String(h).padStart(2, '0')}:30:00Z`)

test('a long-lived box that is down: start it and type the re-arm line (start §3c)', () => {
  const down = box({ job: 'pr-check' })
  const up = box({ job: 'merge-gate' }, { state: 'running' })
  const acts = longlived.run(world({ boxes: [down, up] }))
  assert.equal(acts.length, 1)
  const a = acts[0]
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.line, REARM)
  assert.equal(a.box.id, down.id)
  assert.equal(a.longLived, true)
})

test('found by job tag: every long-lived job, not archived ones', () => {
  const boxes = ['merge-gate', 'merge-queue', 'pr-check', 'merge-score'].map((job) => box({ job }))
  boxes.push(box({ job: 'merge-score' }, { state: 'archived' }), box({ job: 'deliver' }))
  assert.equal(longlived.run(world({ boxes })).length, 4)
})

test('a held box is never started (2026-11-26)', () => {
  assert.deepEqual(longlived.run(world({ boxes: [box({ job: 'pr-check', held: '' })] })), [])
})

test('Norm is left out of the heartbeat; start-boxes starts it outside its sleep, typing nothing', () => {
  const norm = box({ job: 'norm' })
  assert.deepEqual(longlived.run(world({ boxes: [norm], now: at(18) })), [])
  const acts = startActions(world({ boxes: [norm], now: at(18) }), { norm: true })
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['startBox'],
  )
  assert.deepEqual(startActions(world({ boxes: [norm], now: at(3) }), { norm: true }), [])
})

test('Norm sleeps 01:00-16:00 UTC', () => {
  assert.equal(normAsleep(at(0)), false)
  assert.equal(normAsleep(at(1)), true)
  assert.equal(normAsleep(at(15)), true)
  assert.equal(normAsleep(at(16)), false)
})

test('a pause does not hold the long-lived boxes; a stop does', () => {
  const paused = config((c) => {
    c.workers.paused = true
  })
  assert.equal(
    longlived.run(world({ config: paused, boxes: [box({ job: 'pr-check' })] })).length,
    1,
  )
  const stopped = config((c) => {
    c.workers.stopped = true
  })
  assert.deepEqual(longlived.run(world({ config: stopped, boxes: [box({ job: 'pr-check' })] })), [])
})
