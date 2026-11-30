import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { QueueFile, formatQueue, listLines, parseQueue, queueCommand } from '../src/queue.ts'
import { readFixture } from './helpers.ts'

// queue.jsonl was written by scripts/queue (add, add, add, done 1, drop 3).
const OLD = readFixture('queue.jsonl')

test("scripts/queue's file reads, and lists as it listed", () => {
  const e = parseQueue(OLD)
  assert.deepEqual(listLines(e, true), [
    '#1 2026-11-30T06:29Z [done] Wake the merge bot (discobox#1400)\n     owner: do it after lunch\n     note: woke it',
    '#2 2026-11-30T06:29Z [open] Launch held for load after: load<100',
    '#3 2026-11-30T06:29Z [dropped] A check',
  ])
  assert.deepEqual(listLines(e, false), [
    '#2 2026-11-30T06:29Z [open] Launch held for load after: load<100',
  ])
  // Written back byte for byte, keys in the same order.
  assert.equal(formatQueue(e), OLD)
})

function run(path: string, argv: string[], now = '2026-11-30T07:05:00Z') {
  const out: string[] = []
  const code = queueCommand(
    argv,
    new QueueFile(path),
    new Date(now),
    (l) => out.push(l),
    (l) => out.push(l),
  )
  return { code, out }
}

test('add, done and drop write the lines scripts/queue wrote', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'queue-')), 'queue.jsonl')
  writeFileSync(path, OLD)
  assert.deepEqual(
    run(path, ['add', 'Copy the logs in', '--ref', 'box', '--after', 'disk>50']).out,
    ['queued #4: Copy the logs in'],
  )
  assert.deepEqual(run(path, ['done', '2', 'launched']).out, ['#2 done'])
  const lines = readFileSync(path, 'utf8').trim().split('\n')
  assert.equal(
    lines[3],
    '{"id":4,"at":"2026-11-30T07:05Z","text":"Copy the logs in","ref":"box","ownerWords":"","after":"disk>50","status":"open"}',
  )
  assert.equal(
    lines[1],
    '{"id":2,"at":"2026-11-30T06:29Z","text":"Launch held for load","ref":"","ownerWords":"","after":"load<100","status":"done","closedAt":"2026-11-30T07:05Z","note":"launched"}',
  )
  assert.deepEqual(run(path, ['list']).out, [
    '#4 2026-11-30T07:05Z [open] Copy the logs in (box) after: disk>50',
  ])
})

test('a missing file is an empty queue; bad use exits 2', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'queue-')), 'none', 'queue.jsonl')
  assert.deepEqual(run(path, ['list']), { code: 0, out: [] })
  assert.equal(run(path, ['add']).code, 2)
  assert.equal(run(path, ['add', 'x', '--bogus', 'y']).code, 2)
  assert.equal(run(path, ['done']).code, 2)
  assert.equal(run(path, ['frob']).code, 2)
  assert.deepEqual(run(path, ['add', 'first']).out, ['queued #1: first'])
})
