import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localUp } from '../src/world.ts'
import { box, config } from './helpers.ts'

test("localUp counts factory jobs only: not the owner's boxes or the manager's (owner, 2026-12-17)", () => {
  const c = config()
  const up = { state: 'running' as const, pool: c.workers.localPool }
  const boxes = [
    box({ job: 'validate-main-install' }, up),
    box({ job: 'deliver', issue: '2299' }, up),
    box({ job: 'adhoc' }, up),
    box({ job: 'prototype' }, up),
    box({}, up),
    box({ manager: '' }, up),
    box({ job: 'merge-gate' }, up),
  ]
  assert.equal(localUp(boxes, c), 2)
})
