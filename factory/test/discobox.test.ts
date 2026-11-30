import assert from 'node:assert/strict'
import { test } from 'node:test'
import { atPrompt, parseBoxes, selfId, wake } from '../src/discobox.ts'
import { FakeDiscobox, fixtureBoxes } from './helpers.ts'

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

test('the prompt is seen at the bottom of the screen only', () => {
  assert.ok(atPrompt('working...\n\n❯ \n  ⏵⏵ bypass permissions on'))
  assert.ok(!atPrompt('❯ old prompt\n' + 'output\n'.repeat(12)))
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

test('wake with no prompt types nothing and fails loudly', async () => {
  const d = new FakeDiscobox([], 'Do you want to proceed?\n 1. Yes\n 2. No')
  await assert.rejects(wake(d, 'sbx_x', 'carry on', { pollMs: 1, tries: 2 }), /no harness prompt/)
  assert.deepEqual(d.calls, [['start', 'sbx_x']])
})
