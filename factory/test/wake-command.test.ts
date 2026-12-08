import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxIdOf, planWake, wakeCommand } from '../src/commands/wake.ts'
import type { Box } from '../src/discobox.ts'
import { FakeDiscobox, box, config, readFixture } from './helpers.ts'

const screen = (name: string) => readFixture(`screens/${name}.txt`)

async function wake(
  b: Box[],
  screenText: string,
  opts: { apply?: boolean; arg?: string; c?: ReturnType<typeof config> } = {},
) {
  const dbx = new FakeDiscobox(b, screenText)
  const out: string[] = []
  const code = await wakeCommand({
    config: opts.c ?? config(),
    dbx,
    boxArg: opts.arg ?? b[0]?.id ?? 'sbx_none',
    line: 'Rebase on main and push.',
    apply: opts.apply ?? true,
    print: (l) => out.push(l),
    printErr: (l) => out.push(l),
    timing: { pollMs: 1, tries: 2 },
    settleMs: 0,
  })
  return { code, out, calls: dbx.calls }
}

test('a sleeping worker: started, then typed at its prompt', async () => {
  const b = box({ job: 'deliver', issue: '5' })
  const r = await wake([b], screen('idle'))
  assert.equal(r.code, 0)
  assert.deepEqual(r.calls, [
    ['start', b.id],
    ['send', b.id, 'Rebase on main and push.'],
    ['sendKey', b.id, 'Enter'],
  ])
  assert.ok(r.out.includes(`woke ${b.id}`))
})

test("refused: the owner's boxes", async () => {
  for (const job of ['adhoc', 'prototype']) {
    const r = await wake([box({ job })], screen('idle'))
    assert.equal(r.code, 1, job)
    assert.match(r.out[0] ?? '', /^refused .*owner's own box/, job)
    assert.deepEqual(r.calls, [], job)
  }
})

test("refused: Norm's box (only snapshots are typed into it)", async () => {
  const r = await wake([box({ job: 'norm' }, { state: 'running', agent: 'idle' })], screen('idle'))
  assert.equal(r.code, 1)
  assert.match(r.out[0] ?? '', /only snapshots/)
  assert.ok(!r.calls.some((c) => c[0] === 'send'))
})

test('refused: a running box with a dialog open, from its live screen or its ls state', async () => {
  const running = box({ job: 'deliver', issue: '5' }, { state: 'running', agent: 'idle' })
  const r = await wake([running], screen('question'))
  assert.equal(r.code, 1)
  assert.match(r.out[0] ?? '', /dialog open/)
  assert.deepEqual(r.calls, [])
  const blocked = box({ job: 'deliver', issue: '5' }, { state: 'running', agent: 'blocked' })
  assert.equal((await wake([blocked], screen('booting'))).code, 1)
})

test('a Claude Code box its ls state calls blocked, at its plain prompt after a suspend, is typed into (2026-12-08)', async () => {
  const blocked = box({ job: 'community', pr: '70' }, { state: 'running', agent: 'blocked' })
  const r = await wake([blocked], screen('idle'))
  assert.equal(r.code, 0)
  assert.ok(r.calls.some((c) => c[0] === 'send'))
  // a real dialog still refuses
  assert.equal((await wake([blocked], screen('permission'))).code, 1)
})

test('a Codex box its ls state calls blocked, sitting at its plain prompt, is typed into (2026-12-08)', async () => {
  const codex = [
    '■ Conversation interrupted - tell the model what to do differently.',
    '',
    '› Ask Codex to do anything',
    '  GPT-6.2-Sol default · /workspace/discobox · Ready · Context 89% left · Standard',
    '  ← for agents · ? for shortcuts',
  ].join('\n')
  const blocked = box({ job: 'rebase', pr: '70' }, { state: 'running', agent: 'blocked' })
  const r = await wake([blocked], codex)
  assert.equal(r.code, 0)
  assert.ok(r.calls.some((c) => c[0] === 'send'))
})

test('a sleeping box that wakes into a dialog: nothing typed, FAILED', async () => {
  const b = box({ job: 'deliver', issue: '5' })
  const r = await wake([b], screen('permission'))
  assert.equal(r.code, 1)
  assert.deepEqual(r.calls, [['start', b.id]])
  assert.ok(r.out.some((l) => /^FAILED .*dialog is open/.test(l)))
})

test('a dry run says what it would do and touches nothing; discobox:/// addresses work', async () => {
  const b = box({ job: 'deliver', issue: '5' })
  const r = await wake([b], screen('idle'), { apply: false, arg: `discobox:///${b.id}` })
  assert.equal(r.code, 0)
  assert.deepEqual(r.calls, [])
  assert.match(r.out[0] ?? '', /^wake: wake discobox:\/\/\/sbx_test/)
  assert.equal(boxIdOf('discobox://host/sbx_abc'), 'sbx_abc')
})

test('while paused: a running worker is typed into; a sleeping one outside pausedExcept is not started', async () => {
  const c = config((x) => {
    x.workers.paused = true
    x.workers.pausedExcept = []
  })
  const up = box({ job: 'deliver', issue: '5' }, { state: 'running', agent: 'idle' })
  assert.equal((await wake([up], screen('idle'), { c })).code, 0)
  const asleep = box({ job: 'deliver', issue: '5' })
  const r = await wake([asleep], screen('idle'), { c })
  assert.equal(r.code, 1)
  assert.match(r.out[0] ?? '', /paused/)
})

test('an unknown or archived box is refused', async () => {
  assert.equal((await wake([], '', { arg: 'sbx_nope' })).code, 1)
  assert.equal((await wake([box({ job: 'deliver' }, { state: 'archived' })], '')).code, 1)
})

test("a blocked agent whose screen can't be read is refused as unreadable, not as a dialog (2026-12-08)", () => {
  const b = box({ job: 'deliver', issue: '5' }, { state: 'running', agent: 'blocked' })
  const p = planWake(b, b.id, 'carry on', '', '502 the pool could not be reached')
  assert.ok('refused' in p)
  assert.match(p.refused, /couldn't be read \(502 the pool could not be reached\)/)
  assert.doesNotMatch(p.refused, /dialog/)
})
