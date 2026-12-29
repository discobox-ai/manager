import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EventsState, MirrorItem } from '../src/commands/mirror-events.ts'
import { mirrorEvents } from '../src/commands/mirror-events.ts'

const repos = [
  { name: 'o/app', defaultBranch: 'main' },
  { name: 'o/app-security', defaultBranch: 'main', private: true, mirrorOf: 'o/app' },
]

function run(items: MirrorItem[], s: EventsState, fail = false) {
  const lines: string[] = []
  let state = s
  return mirrorEvents({
    config: { repos },
    gh: {
      updatedSince: async (_r, since) => {
        if (fail) throw new Error('GET: 403 blocked')
        return items.filter((i) => i.updated_at >= since)
      },
    },
    state: { read: () => state, write: (x) => (state = x) },
    now: new Date('2026-12-29T17:00:00Z'),
    print: (l) => lines.push(l),
  }).then((code) => ({ code, lines, state }))
}

test('mirror-events: the first run records the time and prints nothing', async () => {
  const r = await run([{ number: 1, state: 'open', updated_at: '2026-12-29T10:00:00Z' }], {})
  assert.deepEqual(r.lines, [])
  assert.equal(r.state['o/app-security'], '2026-12-29T17:00:00.000Z')
})

test('mirror-events: one line per changed item, no title, and the mark moves on', async () => {
  const items: MirrorItem[] = [
    { number: 1, state: 'open', updated_at: '2026-12-29T17:00:00Z' },
    { number: 2, state: 'open', updated_at: '2026-12-29T17:05:00Z', user: { login: 'a-user' } },
    { number: 3, state: 'closed', updated_at: '2026-12-29T17:06:00Z', pull_request: {} },
  ]
  const r = await run(items, { 'o/app-security': '2026-12-29T17:00:00Z' })
  assert.deepEqual(r.lines, [
    'mirror-event: o/app-security#2 issue open, updated 2026-12-29T17:05:00Z, opened by a-user',
    'mirror-event: o/app-security#3 pr closed, updated 2026-12-29T17:06:00Z',
  ])
  assert.equal(r.state['o/app-security'], '2026-12-29T17:06:00Z')
  const again = await run(items, r.state)
  assert.deepEqual(again.lines, [])
})

test('mirror-events: a failed read is a line and keeps the mark', async () => {
  const r = await run([], { 'o/app-security': '2026-12-29T17:00:00Z' }, true)
  assert.equal(r.code, 1)
  assert.match(r.lines[0]!, /reading o\/app-security failed: GET: 403/)
  assert.equal(r.state['o/app-security'], '2026-12-29T17:00:00Z')
})
