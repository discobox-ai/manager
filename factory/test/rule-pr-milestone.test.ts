import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partOf, prMilestone } from '../src/rules/pr-milestone.ts'
import { APP, issue, pr, world } from './helpers.ts'

const V1 = { number: 1, title: 'v1.0' }
const V2 = { number: 2, title: 'v2.0' }
const closing = (milestone: typeof V1 | null, repo = APP) => ({
  number: 7,
  state: 'OPEN',
  labels: [],
  repo,
  milestone,
})

test('a PR of ours gets the milestone of the issue it closes', () => {
  const a = prMilestone.run(world({ repo: { prs: [pr({ closes: [closing(V1)] })] } }))[0]
  assert.ok(a?.kind === 'setMilestone')
  assert.deepEqual(a.milestone, V1)
  assert.deepEqual(a.target, { type: 'pr', repo: APP, number: 100, state: 'OPEN' })
})

test('the issue moved milestone: the PR follows; already the same, nothing', () => {
  const moved = pr({ milestone: V1, closes: [closing(V2)] })
  const a = prMilestone.run(world({ repo: { prs: [moved] } }))[0]
  assert.ok(a?.kind === 'setMilestone')
  assert.equal(a.milestone.number, 2)
  const same = pr({ milestone: V2, closes: [closing(V2)] })
  assert.deepEqual(prMilestone.run(world({ repo: { prs: [same] } })), [])
})

test('with no closing reference, the `Part of #N` issue decides', () => {
  const p = pr({ body: 'Part of #7: the first half.' })
  const w = world({ repo: { prs: [p], issues: [issue({ number: 7, milestone: V2 })] } })
  const a = prMilestone.run(w)[0]
  assert.ok(a?.kind === 'setMilestone')
  assert.equal(a.milestone.number, 2)
  assert.deepEqual(partOf('part of #3, Part of #12'), [3, 12])
})

test('never cleared, never from another repository, never on a PR not ours', () => {
  for (const p of [
    pr({ milestone: V1, closes: [closing(null)] }),
    pr({ closes: [closing(V1, 'example-org/other')] }),
    pr({ author: 'a-contributor', closes: [closing(V1)] }),
  ]) {
    assert.deepEqual(prMilestone.run(world({ repo: { prs: [p] } })), [])
  }
})

test('issues in different milestones: a check, nothing set', () => {
  const p = pr({ closes: [closing(V1), { ...closing(V2), number: 8 }] })
  assert.deepEqual(
    prMilestone.run(world({ repo: { prs: [p] } })).map((a) => a.kind),
    ['flag'],
  )
})
