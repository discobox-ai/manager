import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DialogOpenError,
  atPrompt,
  lineTaken,
  parseBoxes,
  screenBottom,
  screenState,
  selfId,
  wake,
} from '../src/discobox.ts'
import { FakeDiscobox, fixtureBoxes, readFixture } from './helpers.ts'

test('ls -o json parses tags, state and the primary agent', () => {
  const boxes = fixtureBoxes()
  const draft = boxes.find((b) => b.id === 'sbx_testdraft0001')
  assert.equal(draft?.state, 'stopped')
  assert.equal(draft?.tags.pr, '20')
  assert.equal(draft?.agent, 'done')
  // The primary session, not the first one.
  assert.equal(boxes.find((b) => b.id === 'sbx_testworking01')?.agent, 'working')
  assert.equal(boxes.find((b) => b.id === 'sbx_testmerged001')?.agent, 'none')
})

test('output that is not JSON says the CLI is older than the server', () => {
  assert.throws(
    () => parseBoxes('Error: unexpected field "approvedAs"'),
    /older than the server: upgrade/,
  )
  assert.throws(() => parseBoxes('{"items": []}'), /no sandboxes list.*upgrade/)
})

const screen = (name: string): string => readFixture(`screens/${name}.txt`)

test('screen state: the prompt, idle or working, with blank rows below', () => {
  assert.equal(screenState(screen('idle')), 'prompt')
  assert.equal(screenState(screen('working')), 'prompt')
  assert.equal(screenState(screen('login')), 'prompt')
})

test("screen state: a dialog's cursor is not a prompt (scripts/wake took it for one)", () => {
  assert.equal(screenState(screen('question')), 'dialog')
  assert.equal(screenState(screen('permission')), 'dialog')
  assert.ok(!atPrompt(screen('question')))
})

test('screen state: an answered dialog in scrollback is not open; only the bottom counts', () => {
  assert.equal(screenState(screen('answered-in-scrollback')), 'prompt')
  assert.ok(!atPrompt(`❯ old prompt\n${'output\n'.repeat(20)}`))
  assert.equal(screenState(screen('booting')), 'unknown')
})

test('the bottom of a screen drops the blank rows below the text', () => {
  const b = screenBottom(screen('idle'))
  assert.match(b.at(-1) ?? '', /bypass permissions/)
  assert.ok(b.length <= 15)
})

test('the manager box id comes from DISCOBOX_ADDRESS', () => {
  assert.equal(selfId({ DISCOBOX_ADDRESS: 'discobox://host-id/sbx_abc123' }), 'sbx_abc123')
  assert.equal(selfId({}), '')
})

test('wake starts the box, waits for the prompt, types one line and Enter', async () => {
  const d = new FakeDiscobox([], '❯ ')
  await wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 3 })
  assert.deepEqual(d.calls, [
    ['start', 'sbx_x'],
    ['send', 'sbx_x', 'carry on'],
    ['sendKey', 'sbx_x', 'Enter'],
  ])
})

// 2026-12-15: four wakes lost in a server restart; the keys "went" and the
// heartbeat spent their once-keys, but the boxes never saw them.
test('wake confirms the line was taken: the harness is working', async () => {
  const d = new FakeDiscobox([], screen('idle'))
  await wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 3 })
  assert.equal(d.calls.filter((c) => c[1] === 'sbx_x' && c[2] === 'Enter').length, 1)
  assert.equal(lineTaken(screen('idle'), screen('working'), 'carry on'), 'taken')
})

test('wake confirms the line was taken: its text shows above the input line', () => {
  const line = 'Manager here: the base moved; rebase the branch onto main and push it'
  const after = [
    '> Manager here: the base moved; rebase the branch onto main and',
    '  push it',
    '',
    '─'.repeat(40),
    '❯ ',
    '─'.repeat(40),
    '  ⏵⏵ bypass permissions on (shift+tab to cycle)',
  ].join('\n')
  assert.equal(lineTaken(screen('idle'), after, line), 'taken')
  // The same text already on screen before it was typed is no proof.
  assert.equal(lineTaken(after, after, line), 'no')
  // An empty prompt, unchanged: not taken.
  assert.equal(lineTaken(screen('idle'), screen('idle'), line), 'no')
})

test('wake whose keys were dropped throws, so the heartbeat retries', async () => {
  const d = new FakeDiscobox([], screen('idle'))
  d.takes = 'drop'
  await assert.rejects(
    wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 3 }),
    /typed the line but the box didn't take it; will retry/,
  )
  assert.equal(d.calls.filter((c) => c[2] === 'Enter').length, 1)
})

test('a line left in the input line gets one more Enter, then throws', async () => {
  const d = new FakeDiscobox([], screen('idle'))
  d.takes = 'hold'
  await assert.rejects(wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 3 }), /didn't take it/)
  assert.equal(d.calls.filter((c) => c[2] === 'Enter').length, 2)
  assert.equal(lineTaken(screen('idle'), '❯ carry on', 'carry on'), 'held')
  // A placeholder in an empty input line is not the line.
  assert.equal(lineTaken('❯ ', '❯ Try "fix lint errors"', 'carry on'), 'no')
})

test('screen state: Codex still starting under its prompt is not ready', () => {
  const starting = [
    '• Resuming session…',
    '› Ask Codex to do anything',
    '  Waiting for startup · esc cancel',
  ].join('\n')
  assert.equal(screenState(starting), 'unknown')
})

test('screen state: a bare shell is not a prompt (a Codex harness that exited)', () => {
  assert.equal(screenState(screen('shell')), 'shell')
  assert.ok(!atPrompt(screen('shell')))
})

test('wake into a bare shell restarts the box once, then types at the harness prompt', async () => {
  const d = new FakeDiscobox([], screen('shell'))
  d.afterRestart = screen('idle')
  await wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 4 })
  assert.deepEqual(d.calls, [
    ['start', 'sbx_x'],
    ['restart', 'sbx_x'],
    ['send', 'sbx_x', 'carry on'],
    ['sendKey', 'sbx_x', 'Enter'],
  ])
  const stuck = new FakeDiscobox([], screen('shell'))
  await assert.rejects(wake(stuck, 'sbx_x', 'carry on', { pollMs: 1, tries: 4 }), /bare shell/)
  assert.ok(!stuck.calls.some((c) => c[0] === 'send'))
})

test('wake into a dialog types nothing and says why', async () => {
  const d = new FakeDiscobox([], screen('question'))
  await assert.rejects(wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 3 }), DialogOpenError)
  assert.deepEqual(d.calls, [['start', 'sbx_x']])
})

test("wake answers Claude Code's autocompact notice with Enter, never Escape, then types (2026-12-31)", async () => {
  const picker = [
    ' Autocompact now defaults to 400k tokens',
    '',
    ' ❯ 1. Apply',
    '   2. Apply (Opus only)',
    '   3. Keep 1M',
    '',
    ' Enter to confirm · Esc to cancel',
  ].join('\n')
  const d = new FakeDiscobox([], picker)
  // Escape now quits Claude Code to the shell (2026-12-31); Enter takes the default.
  d.afterEscape = '$ '
  d.afterDialogEnter = '❯ '
  await wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 3 })
  assert.deepEqual(d.calls, [
    ['start', 'sbx_x'],
    ['sendKey', 'sbx_x', 'Enter'],
    ['send', 'sbx_x', 'carry on'],
    ['sendKey', 'sbx_x', 'Enter'],
  ])
})

test('wake with no prompt types nothing and fails loudly', async () => {
  const d = new FakeDiscobox([], screen('booting'))
  await assert.rejects(wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 2 }), /no harness prompt/)
  assert.deepEqual(d.calls, [['start', 'sbx_x']])
})
