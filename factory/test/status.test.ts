import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Host } from '../src/commands/status.ts'
import { statusReport } from '../src/commands/status.ts'
import { box, config, fixtureBoxes } from './helpers.ts'

const host: Host = {
  load: [1, 2, 3],
  cpus: 64,
  freeGiB: 120,
  agents: [{ name: 'manager-chat', state: 'idle' }],
  queueOpen: 4,
  credentials: ['github-bot (GH_TOKEN → api.github.com) [expires 2026-12-25]'],
}

test('status: host, sessions, long-lived boxes, mid-job workers, parked and untagged boxes', () => {
  const norm = box({ job: 'norm', held: '' })
  const parked = box({ issue: '8', job: 'deliver' }, { state: 'running' })
  const lines = statusReport({
    config: config(),
    boxes: [...fixtureBoxes(), norm, parked],
    host,
    self: 'sbx_testmanager000',
    parked: new Set([parked.id]),
    now: new Date('2026-11-29T18:00:00Z'),
  })
  const text = lines.join('\n')
  assert.match(
    text,
    /load: 1\.00 2\.00 3\.00 \(64 CPUs, limit 100\) {2}disk free: 120G \(floor 60G\)/,
  )
  assert.match(text, /manager-chat idle\nmanager-loop: NOT RUNNING/)
  assert.match(text, /DOWN {3}sbx_testprcheck01 pr-check app stopped/)
  assert.match(text, new RegExp(`held {3}${norm.id} norm`))
  // Mid-job: stopped, no state tag. The draft box qualifies; the ready one doesn't.
  assert.match(text, /sbx_testdraft0001 deliver app#10 pr=20 stopped/)
  assert.doesNotMatch(text, /sbx_testmerged001 deliver/)
  assert.match(text, new RegExp(`RUNNING ${parked.id}`))
  assert.match(text, /sbx_testnotags001 stopped created 2026-11-29T10:00 half a launch/)
  assert.match(text, /open to-do entries: 4/)
})
