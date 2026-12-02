import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aliveReport, nextAlive } from '../src/commands/alive.ts'

const T = (min: number) => new Date(Date.parse('2026-12-02T12:00:00Z') + min * 60_000)

test('a fresh heartbeat with no old flags is alive', () => {
  assert.deepEqual(aliveReport(nextAlive(undefined, T(0), ['a x']), T(10)), [])
})

test('no heartbeat, a stale one, or a flag repeated for 2 hours is reported', () => {
  assert.equal(aliveReport(undefined, T(0)).length, 1)
  assert.match(
    aliveReport(nextAlive(undefined, T(0), []), T(31))[0] ?? '',
    /no full heartbeat since/,
  )
  let s = nextAlive(undefined, T(0), ['liveness discobox:///sbx_1', 'gone x'])
  s = nextAlive(s, T(119), ['liveness discobox:///sbx_1', 'new y'])
  assert.deepEqual(s.flags, {
    'liveness discobox:///sbx_1': T(0).toISOString(),
    'new y': T(119).toISOString(),
  })
  assert.deepEqual(aliveReport(nextAlive(s, T(120), Object.keys(s.flags)), T(121)), [
    `unhandled since ${T(0).toISOString()}: liveness discobox:///sbx_1`,
  ])
})
