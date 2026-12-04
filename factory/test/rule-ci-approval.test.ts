import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ciApproval } from '../src/rules/ci-approval.ts'
import { BOT, pr, world } from './helpers.ts'

const HEAD = '1234567890abcdef1234567890abcdef12345678'
const read = (sha: string, author = BOT) => ({
  author,
  at: '2026-12-04T00:00:00Z',
  body: `**Community review: safety read** at \`${sha}\`\n\n- Verdict: **safe to run CI**`,
})
const acts = (over: Parameters<typeof pr>[0]) =>
  ciApproval.run(world({ repo: { prs: [pr({ labels: ['needs-ci-approval'], ...over })] } }))

test('the label comes off once CI has started at the head', () => {
  for (const ci of ['PENDING', 'SUCCESS', 'FAILURE'] as const) {
    const [a] = acts({ ci, comments: [read(HEAD)] })
    assert.equal(a?.kind, 'label')
    assert.deepEqual(a?.kind === 'label' ? a.remove : [], ['needs-ci-approval'])
  }
})

test('waiting with a read of the head: nothing to do', () => {
  assert.deepEqual(acts({ ci: 'NONE', comments: [read(HEAD)] }), [])
  assert.deepEqual(acts({ ci: 'NONE', comments: [read(HEAD.slice(0, 7))] }), [])
})

test('waiting with no read, or a read of an older head, or one not by us: flagged', () => {
  for (const comments of [[], [read('abcdef0123456')], [read(HEAD, 'the-author')]]) {
    const [a] = acts({ ci: 'NONE', comments })
    assert.equal(a?.kind, 'flag')
  }
  // The latest read counts: an old one after a newer read of the head is not the latest.
  const [a] = acts({ ci: 'NONE', comments: [read(HEAD), read('abcdef0123456')] })
  assert.equal(a?.kind, 'flag')
})

test('the label goes on when a read of the head is posted and CI waits', () => {
  const run = (over: Parameters<typeof pr>[0]) =>
    ciApproval.run(world({ repo: { prs: [pr(over)] } }))
  const [a] = run({ ci: 'NONE', comments: [read(HEAD)] })
  assert.equal(a?.kind, 'label')
  assert.deepEqual(a?.kind === 'label' ? a.add : [], ['needs-ci-approval'])
  // no read, a read of another head, one not by us, or CI already started: nothing
  assert.deepEqual(run({ ci: 'NONE' }), [])
  assert.deepEqual(run({ ci: 'NONE', comments: [read('abcdef0123456')] }), [])
  assert.deepEqual(run({ ci: 'NONE', comments: [read(HEAD, 'the-author')] }), [])
  assert.deepEqual(run({ ci: 'SUCCESS', comments: [read(HEAD)] }), [])
})
