import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ciApproval } from '../src/rules/ci-approval.ts'
import { pr, world } from './helpers.ts'

test('ci-approval takes the retired needs-ci-approval label off, and does nothing else (owner, 2026-12-09)', () => {
  const [a, ...rest] = ciApproval.run(
    world({ repo: { prs: [pr({ labels: ['community', 'needs-ci-approval'] })] } }),
  )
  assert.deepEqual(rest, [])
  assert.ok(a?.kind === 'label')
  assert.deepEqual(a.remove, ['needs-ci-approval'])
  assert.deepEqual(a.add, [])
  assert.deepEqual(ciApproval.run(world({ repo: { prs: [pr({ labels: ['community'] })] } })), [])
})
