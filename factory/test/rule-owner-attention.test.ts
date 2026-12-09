import assert from 'node:assert/strict'
import { test } from 'node:test'
import { plan } from '../src/commands/heartbeat.ts'
import { enforceGates } from '../src/plan.ts'
import type { Action } from '../src/plan.ts'
import { GATES } from '../src/gates.ts'
import { prInReview } from '../src/rules/pr-in-review.ts'
import { ownerAttention } from '../src/rules/owner-attention.ts'
import { APP, OWNER, config, issue, pr, processCheck, world, review } from './helpers.ts'

const acts = (w: Parameters<typeof ownerAttention.run>[0]) =>
  ownerAttention
    .run(w)
    .map((a) => (a.kind === 'assign' ? `${a.on ? '+' : '-'}${a.target.number}` : a.kind))

test('anything waiting on the owner is assigned to them: review, input, decision; not the retired CI approval', () => {
  const w = world({
    repo: {
      prs: [
        pr({ number: 10, labels: ['status/in-review'] }),
        pr({ number: 11, labels: ['community', 'needs-ci-approval'], author: 'a-contributor' }),
      ],
      issues: [
        issue({ number: 1, labels: ['status/needs-input'] }),
        issue({ number: 2, labels: ['status/needs-decision'] }),
        issue({ number: 3, labels: ['status/in-progress'] }),
      ],
    },
  })
  assert.deepEqual(acts(w), ['+10', '+1', '+2'])
})

test('the owner comes off what no longer waits on them; already right, nothing', () => {
  const w = world({
    repo: {
      prs: [
        pr({ number: 10, labels: ['status/in-progress'], assignees: [OWNER] }),
        pr({ number: 12, labels: ['status/in-review'], assignees: [OWNER] }),
      ],
      issues: [
        issue({ number: 1, labels: ['status/ready'], assignees: [OWNER, 'someone-else'] }),
        issue({ number: 2, labels: [], assignees: ['someone-else'] }),
      ],
    },
  })
  assert.deepEqual(acts(w), ['-10', '-1'])
})

test('a PR labelled in review in the same run is assigned in that run', () => {
  const p = pr({ number: 30 })
  p.comments = [processCheck(p), review(p)]
  const { actions } = plan(world({ repo: { prs: [p] } }), [ownerAttention, prInReview])
  assert.deepEqual(
    actions.map((a) => `${a.rule} ${a.kind}`),
    ['pr-in-review label', 'owner-attention assign'],
  )
})

test('the guard assigns only the owner, and never touches a PR not open', () => {
  const a = (login: string, state = 'OPEN'): Action =>
    ({
      kind: 'assign',
      rule: 't',
      target: { type: 'pr', repo: APP, number: 1, state },
      login,
      on: true,
      why: '',
      gate: GATES.ownerAttention,
    }) as unknown as Action
  const ctx = { config: config(), runningWorkers: 0, runningTriage: 0 }
  const r = enforceGates([a(OWNER), a('someone-else'), a(OWNER, 'MERGED')], ctx)
  assert.equal(r.kept.length, 1)
  assert.match(r.refused[0]?.reason ?? '', /only the owner/)
  assert.match(r.refused[1]?.reason ?? '', /merged or closed/)
})
