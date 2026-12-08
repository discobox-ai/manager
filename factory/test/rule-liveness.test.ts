import assert from 'node:assert/strict'
import { test } from 'node:test'
import { liveness } from '../src/rules/liveness.ts'
import type { Box } from '../src/discobox.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { NOW, box, issue, pr, world } from './helpers.ts'

const ROOM = { load1: 1, freeGiB: 500 }
const HOUR_AGO = new Date(NOW.getTime() - 61 * 60 * 1000).toISOString()
const asleep = (n: number, over: Partial<Box> = {}, tags: Record<string, string> = {}) =>
  box({ job: 'deliver', issue: String(n), ...tags }, { pool: 'archil', ...over })
const inProgress = (...ns: number[]) =>
  ns.map((n) => issue({ number: n, labels: ['status/in-progress'] }))
const acts = (w: ReturnType<typeof world>) =>
  liveness
    .run(w)
    .map((a) =>
      a.kind === 'wakeBox' ? `wake ${a.box.id}` : a.kind === 'flag' ? `flag ${a.subject}` : a.kind,
    )

test('a stopped worker of an in-progress issue with no state tag and no open PR is woken', () => {
  const b = asleep(1)
  const [a] = liveness.run(world({ boxes: [b], host: ROOM, repo: { issues: inProgress(1) } }))
  assert.equal(a?.kind, 'wakeBox')
  assert.equal(a?.kind === 'wakeBox' && a.running, false)
  assert.match(
    a?.kind === 'wakeBox' ? (a.once ?? '') : '',
    new RegExp(`^liveness:${b.id}:2026-11-29T12$`),
  )
})

test('a running worker idle at its prompt for an hour is woken; a recent or working one is not', () => {
  const idle = asleep(1, { state: 'running', agent: 'idle', since: HOUR_AGO })
  const recent = asleep(2, { state: 'running', agent: 'idle', since: NOW.toISOString() })
  const working = asleep(3, { state: 'running', agent: 'working', since: HOUR_AGO })
  const w = world({
    boxes: [idle, recent, working],
    host: ROOM,
    repo: { issues: inProgress(1, 2, 3) },
  })
  assert.deepEqual(acts(w), [`wake ${idle.id}`])
})

test('a box that says why it waits, has an open PR, or whose issue is not in progress is left alone', () => {
  const boxes = [
    asleep(1, {}, { ready: '' }),
    asleep(2, {}, { blocked: '' }),
    asleep(3, {}, { 'needs-input': '' }),
    asleep(4, {}, { held: '' }),
    asleep(5, {}, { pr: '50' }),
    asleep(6),
    asleep(7, { state: 'archived' }),
    box({ job: 'prototype', issue: '8' }),
    box({ job: 'pr-check', issue: '9' }),
  ]
  const issues = [
    ...inProgress(1, 2, 3, 4, 5, 7, 8, 9),
    issue({ number: 6, labels: ['status/ready'] }),
  ]
  const w = world({ boxes, host: ROOM, repo: { issues, prs: [pr({ number: 50 })] } })
  assert.deepEqual(acts(w), [])
})

test('once an hour; after three wakes in six hours it is flagged instead', () => {
  const b = asleep(1)
  const key = (h: number) =>
    `liveness:${b.id}:${new Date(NOW.getTime() - h * 3600_000).toISOString().slice(0, 13)}`
  const base = { boxes: [b], host: ROOM, repo: { issues: inProgress(1) } }
  assert.deepEqual(acts(world({ ...base, wakes: new MemoryWakeLog([key(0)]) })), [])
  assert.deepEqual(acts(world({ ...base, wakes: new MemoryWakeLog([key(1), key(3)]) })), [
    `wake ${b.id}`,
  ])
  assert.deepEqual(acts(world({ ...base, wakes: new MemoryWakeLog([key(1), key(3), key(5)]) })), [
    `flag discobox:///${b.id}`,
  ])
})

test('stopped boxes start within workers.max, and local ones only while the host has room', () => {
  const many = Array.from({ length: 12 }, (_, i) => asleep(i + 1))
  const w = world({
    boxes: many,
    host: ROOM,
    repo: { issues: inProgress(...many.map((_, i) => i + 1)) },
  })
  const out = acts(w)
  assert.equal(out.filter((x) => x.startsWith('wake')).length, 10)
  assert.deepEqual(out.at(-1), 'flag liveness')
  const local = asleep(1, { pool: 'Default' })
  const full = { load1: 1, freeGiB: 10 }
  assert.deepEqual(acts(world({ boxes: [local], host: full, repo: { issues: inProgress(1) } })), [
    'flag liveness',
  ])
  assert.deepEqual(acts(world({ boxes: [local], repo: { issues: inProgress(1) } })), [
    'flag liveness',
  ])
  assert.deepEqual(acts(world({ boxes: [local], host: ROOM, repo: { issues: inProgress(1) } })), [
    `wake ${local.id}`,
  ])
})

test('a box in error is flagged, not woken', () => {
  const b = asleep(1, { display: 'error' })
  assert.deepEqual(acts(world({ boxes: [b], host: ROOM, repo: { issues: inProgress(1) } })), [
    `flag discobox:///${b.id}`,
  ])
})

test('a box being purged after its archive (stopped, display deleting) is never woken (2026-12-08)', () => {
  for (const display of ['deleting', 'deleted']) {
    const b = asleep(1, { display })
    assert.deepEqual(acts(world({ boxes: [b], host: ROOM, repo: { issues: inProgress(1) } })), [])
  }
})
