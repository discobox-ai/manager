import assert from 'node:assert/strict'
import { test } from 'node:test'
import { idleWorker } from '../src/rules/idle-worker.ts'
import { NOW, box, world } from './helpers.ts'

const HOUR_AGO = new Date(NOW.getTime() - 61 * 60 * 1000).toISOString()
const RECENT = new Date(NOW.getTime() - 10 * 60 * 1000).toISOString()
const up = (tags: Record<string, string>, over = {}) =>
  box(tags, { state: 'running', display: 'running', agent: 'idle', since: HOUR_AGO, ...over })
const flagged = (boxes: ReturnType<typeof box>[]) =>
  idleWorker.run(world({ boxes })).map((a) => (a.kind === 'flag' ? a.subject : a.kind))

test('a worker idle at its prompt for an hour with no state tag is flagged', () => {
  const b = up({ job: 'deliver', issue: '7' })
  assert.deepEqual(flagged([b]), [`discobox:///${b.id}`])
  const done = up({ job: 'adr', issue: '8' }, { agent: 'done' })
  assert.deepEqual(flagged([done]), [`discobox:///${done.id}`])
})

test('a state tag, a recent report, work under way or a stopped box is left alone', () => {
  assert.deepEqual(
    flagged([
      up({ job: 'deliver', issue: '1', ready: '' }),
      up({ job: 'deliver', issue: '2', blocked: '' }),
      up({ job: 'deliver', issue: '3', 'needs-input': '' }),
      up({ job: 'deliver', issue: '4' }, { since: RECENT }),
      up({ job: 'deliver', issue: '5' }, { agent: 'working' }),
      up({ job: 'deliver', issue: '6' }, { state: 'stopped' }),
      up({ job: 'deliver', issue: '9' }, { since: '' }),
    ]),
    [],
  )
})

test('long-lived and owner boxes are not workers', () => {
  assert.deepEqual(flagged([up({ job: 'merge-gate' }), up({ job: 'prototype' }), up({})]), [])
})
