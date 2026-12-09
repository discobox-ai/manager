import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LaunchQueue, runLaunches, takeLock } from '../src/launchqueue.ts'

const dir = () => mkdtempSync(join(tmpdir(), 'launchq-'))

test('the queue keeps one entry per key, oldest first', () => {
  const q = new LaunchQueue(join(dir(), 'q.json'))
  assert.equal(q.add('a', ['next']), true)
  assert.equal(q.add('b', ['pr-review', '--pr', '1']), true)
  assert.equal(q.add('a', ['next']), false)
  assert.deepEqual(
    q.read().map((e) => e.key),
    ['a', 'b'],
  )
  assert.equal(q.shift()?.key, 'a')
  assert.deepEqual(
    q.read().map((e) => e.key),
    ['b'],
  )
})

test('the runner launches the queue one at a time with --apply, then releases its lock', async () => {
  const d = dir()
  const q = new LaunchQueue(join(d, 'q.json'))
  q.add('a', ['next'])
  q.add('b', ['pr-review', '--pr', '1'])
  const ran: string[][] = []
  const n = await runLaunches(
    q,
    join(d, 'lock'),
    async (argv) => (ran.push(argv), 0),
    () => {},
  )
  assert.equal(n, 2)
  assert.deepEqual(ran, [
    ['next', '--apply'],
    ['pr-review', '--pr', '1', '--apply'],
  ])
  assert.deepEqual(q.read(), [])
  assert.ok(takeLock(join(d, 'lock')), 'the lock was released')
})

test("a second runner exits while a live one holds the lock; a dead holder's lock is taken", async () => {
  const d = dir()
  const lock = join(d, 'lock')
  writeFileSync(lock, String(process.pid))
  const q = new LaunchQueue(join(d, 'q.json'))
  q.add('a', ['next'])
  assert.equal(
    await runLaunches(
      q,
      lock,
      async () => 0,
      () => {},
    ),
    0,
  )
  writeFileSync(lock, '999999999')
  assert.equal(
    await runLaunches(
      q,
      lock,
      async () => 0,
      () => {},
    ),
    1,
  )
})

test('a launch that fails or is refused hands its key back, so the heartbeat queues it again', async () => {
  const d = dir()
  const q = new LaunchQueue(join(d, 'q.json'))
  q.add('ok', ['next'])
  q.add('refused', ['next'])
  q.add('threw', ['next'])
  const codes = [0, 1]
  const back: string[] = []
  await runLaunches(
    q,
    join(d, 'lock'),
    async () => {
      const c = codes.shift()
      if (c === undefined) throw new Error('boom')
      return c
    },
    () => {},
    (k) => back.push(k),
  )
  assert.deepEqual(back, ['refused', 'threw'])
})

test('a launch that made a box it could not finish keeps its key', async () => {
  const d = dir()
  const q = new LaunchQueue(join(d, 'q.json'))
  q.add('refused', ['next'])
  q.add('unfinished', ['pr-review', '--pr', '2'])
  const codes: Record<string, number> = { next: 1, 'pr-review': 3 }
  const forgot: string[] = []
  await runLaunches(
    q,
    join(d, 'lock'),
    async (argv) => codes[argv[0]!]!,
    () => {},
    (key) => forgot.push(key),
  )
  assert.deepEqual(forgot, ['refused'])
})
