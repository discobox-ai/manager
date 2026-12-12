import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prStatus } from '../src/rules/pr-status.ts'
import { issue, pr, world } from './helpers.ts'

test("a PR shows its issue's waiting status, and loses it when the issue moves on (owner, 2026-12-12)", () => {
  const blocked = issue({ number: 7, labels: ['status/blocked'] })
  const p = pr({ number: 70, closes: [{ number: 7, state: 'OPEN', labels: ['status/blocked'] }] })
  const [a] = prStatus.run(world({ repo: { prs: [p], issues: [blocked] } }))
  assert.ok(a?.kind === 'label')
  assert.deepEqual([a.add, a.remove], [['status/blocked'], []])
  // already shown: nothing
  const shown = { ...p, labels: ['status/blocked'] }
  assert.deepEqual(prStatus.run(world({ repo: { prs: [shown], issues: [blocked] } })), [])
  // the issue moved on: the copy comes off, in-review stays
  const moved = issue({ number: 7, labels: ['status/in-progress'] })
  const labelled = { ...p, labels: ['status/blocked', 'status/in-review'] }
  const [b] = prStatus.run(world({ repo: { prs: [labelled], issues: [moved] } }))
  assert.ok(b?.kind === 'label')
  assert.deepEqual([b.add, b.remove], [[], ['status/blocked']])
  // a PR paused on its own keeps it
  const paused = { ...p, labels: ['status/paused'] }
  assert.deepEqual(prStatus.run(world({ repo: { prs: [paused], issues: [moved] } })), [])
  // an ADR PR's Part of issue counts too
  const adr = pr({ number: 71, body: 'Part of #7', closes: [] })
  const [c] = prStatus.run(world({ repo: { prs: [adr], issues: [blocked] } }))
  assert.ok(c?.kind === 'label')
  assert.deepEqual(c.add, ['status/blocked'])
})
