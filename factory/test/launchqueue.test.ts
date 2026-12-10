import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LaunchHold, LaunchQueue, runLaunches, staleReview, takeLock } from '../src/launchqueue.ts'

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

test('a pool that is down holds its own launches; with no other pool free, the queue waits', async () => {
  const d = dir()
  const q = new LaunchQueue(join(d, 'q.json'))
  q.add('a', ['pr-review', '--pr', '1'])
  q.add('b', ['pr-review', '--pr', '2'])
  const hold = new LaunchHold(join(d, 'hold.json'))
  const ran: string[] = []
  const forgot: string[] = []
  // The launch holds the pool it tried (factory launch knows which) and exits 4.
  const failOnArchil = async (argv: string[]) => (
    ran.push(argv[2]!),
    hold.set('archil', 'no source'),
    4
  )
  await runLaunches(
    q,
    join(d, 'lock'),
    failOnArchil,
    () => {},
    (key) => forgot.push(key),
    hold,
    undefined,
    ['archil'],
  )
  assert.deepEqual(ran, ['1'])
  assert.deepEqual(forgot, [])
  assert.deepEqual(
    q.read().map((e) => e.key),
    ['a', 'b'],
  )
  assert.ok(hold.active('archil'))
  // A runner started during the hold launches nothing.
  const again = await runLaunches(
    q,
    join(d, 'lock'),
    async () => (ran.push('x'), 0),
    () => {},
    undefined,
    hold,
    undefined,
    ['archil'],
  )
  assert.equal(again, 0)
  assert.deepEqual(ran, ['1'])
  // After it, the queue drains.
  assert.equal(hold.active('archil', new Date(Date.now() + 11 * 60_000)), undefined)
})

test('with another pool free, a launch whose pool failed goes there and the queue carries on (owner, 2026-12-10)', async () => {
  const d = dir()
  const q = new LaunchQueue(join(d, 'q.json'))
  q.add('a', ['pr-review', '--pr', '1'])
  q.add('b', ['pr-review', '--pr', '2'])
  const hold = new LaunchHold(join(d, 'hold.json'))
  const ran: string[] = []
  let first = true
  const launch = async (argv: string[]) => {
    ran.push(argv[2]!)
    if (first) {
      first = false
      hold.set('archil', 'no source')
      return 4
    }
    return 0
  }
  await runLaunches(q, join(d, 'lock'), launch, () => {}, undefined, hold, undefined, [
    'archil',
    'boxd',
  ])
  assert.deepEqual(ran, ['1', '1', '2'])
  assert.deepEqual(q.read(), [])
  assert.deepEqual(hold.held(), ['archil'])
})

test('a queued review is skipped when a review box for its PR was made after it was due (#2181)', async () => {
  const due = Date.parse('2026-12-09T07:59:11Z')
  const key = `pr-review:o/r#2181@${due}`
  const review = (createdAt: string) => ({
    tags: { job: 'pr-review', repo: 'o/r', pr: '2181' },
    createdAt,
  })
  assert.match(staleReview(key, [review('2026-12-09T08:08:29Z')]) ?? '', /already started/)
  assert.equal(staleReview(key, [review('2026-12-09T07:00:00Z')]), undefined)
  assert.equal(staleReview('ready:o/r#5@1', [review('2026-12-09T08:08:29Z')]), undefined)

  const d = dir()
  const q = new LaunchQueue(join(d, 'q.json'))
  q.add(key, ['pr-review'])
  q.add('b', ['next'])
  const ran: string[] = []
  await runLaunches(
    q,
    join(d, 'lock'),
    async (argv) => (ran.push(argv[0]!), 0),
    () => {},
    undefined,
    undefined,
    async (e) => staleReview(e.key, [review('2026-12-09T08:08:29Z')]),
  )
  assert.deepEqual(ran, ['next'])
})
