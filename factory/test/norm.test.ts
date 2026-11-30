import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { NormFiles } from '../src/commands/norm.ts'
import { decide, hourlySlot, normSend, stamp } from '../src/commands/norm.ts'
import type { SnapshotReader } from '../src/github.ts'
import { FakeDiscobox, box, config, readFixture } from './helpers.ts'

class MemFiles implements NormFiles {
  readonly files = new Map<string, string>()
  constructor(init: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(init)) this.files.set(k, v)
  }
  read(n: string) {
    return this.files.get(n)
  }
  write(n: string, t: string) {
    this.files.set(n, t)
  }
  path(n: string) {
    return `/state/${n}`
  }
}

const gh = (queries: string[] = []): SnapshotReader => ({
  searchAll: (_q, q) => {
    queries.push(q)
    return Promise.resolve(JSON.parse(readFixture('graphql-search.json')).data.search.nodes)
  },
})

const norm = box({ job: 'norm' }, { state: 'running', id: 'sbx_testnorm00001' })

async function send(now: string, files: MemFiles, apply = true, boxes = [norm]) {
  const dbx = new FakeDiscobox(boxes)
  const out: string[] = []
  const queries: string[] = []
  const code = await normSend({
    config: config(),
    gh: gh(queries),
    dbx,
    files,
    now: new Date(now),
    apply,
    print: (l) => out.push(l),
    printErr: (l) => out.push(l),
  })
  return { code, out, dbx, queries }
}

test('Norm sleeps 01:00-16:00 UTC: nothing read, nothing sent', async () => {
  const r = await send('2026-11-30T08:37:00Z', new MemFiles())
  assert.equal(r.code, 0)
  assert.deepEqual(r.out, ['Norm sleeps 01:00-16:00 UTC; nothing sent'])
  assert.deepEqual(r.dbx.calls, [])
})

test('the hourly slot sends, types only the snapshot line, and moves norm-last', async () => {
  const files = new MemFiles({
    'norm-last': '2026-11-30T16:37:00Z\n',
    'norm-owner-words.md': '- "ship it" (the owner, on the release)\n',
  })
  const r = await send('2026-11-30T17:37:30Z', files)
  assert.equal(r.code, 0)
  assert.match(r.queries[0] ?? '', /^org:example-org updated:>=2026-11-30T16:37:00Z$/)
  assert.deepEqual(r.dbx.calls, [
    [
      'cp',
      ['/state/norm-20261130T1737Z.md'],
      'sbx_testnorm00001:norm/inbox/20261130T1737Z.md',
      false,
    ],
    ['send', 'sbx_testnorm00001', 'New snapshot: ~/norm/inbox/20261130T1737Z.md'],
    ['sendKey', 'sbx_testnorm00001', 'Enter'],
  ])
  assert.equal(files.read('norm-last'), '2026-11-30T17:37:30Z\n')
  assert.equal(files.read('norm-owner-words.md'), '')
  assert.match(
    files.read('norm-sent.md') ?? '',
    /## What the owner told the manager\n\n- "ship it"/,
  )
  assert.match(r.out.at(-1) ?? '', /^sent New snapshot 20261130T1737Z \(\d+ lines\)$/)
})

test('a status slot sends only on change, and never moves norm-last', async () => {
  const files = new MemFiles({ 'norm-last': '2026-11-30T16:37:00Z' })
  const first = await send('2026-11-30T17:07:00Z', files)
  assert.match(first.out.at(-1) ?? '', /^sent Status update/)
  assert.equal(files.read('norm-last'), '2026-11-30T16:37:00Z')
  const again = await send('2026-11-30T17:22:00Z', files)
  assert.deepEqual(again.out, ['unchanged since last sent; nothing sent (20261130T1722Z)'])
  assert.deepEqual(again.dbx.calls, [])
})

test('a dry run writes nothing and sends nothing', async () => {
  const files = new MemFiles()
  const r = await send('2026-11-30T17:40:00Z', files, false)
  assert.equal(r.code, 0)
  assert.deepEqual(r.dbx.calls, [])
  assert.equal(files.files.size, 0)
  assert.match(r.out[0] ?? '', /send discobox:\/\/\/sbx_testnorm00001 \(norm\).*New snapshot/)
})

test('no Norm box: exit 1', async () => {
  const r = await send('2026-11-30T17:40:00Z', new MemFiles(), true, [])
  assert.deepEqual([r.code, r.out], [1, ['no Norm box']])
})

test('slots and stamps', () => {
  assert.ok(hourlySlot(new Date('2026-11-30T17:35:00Z')))
  assert.ok(hourlySlot(new Date('2026-11-30T17:49:59Z')))
  assert.ok(!hourlySlot(new Date('2026-11-30T17:50:00Z')))
  assert.equal(stamp(new Date('2026-11-30T07:05:09Z')), '20261130T0705Z')
  assert.deepEqual(decide({ now: new Date(), snapshot: ' \n', lastSent: undefined }), {
    send: false,
    message: 'snapshot empty; nothing sent',
    exit: 1,
  })
})
