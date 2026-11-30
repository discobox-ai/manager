import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ciFailed, fixLine } from '../src/rules/ci-failed.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { box, pr, world } from './helpers.ts'

const red = (o: Parameters<typeof pr>[0] = {}) => pr({ number: 60, ci: 'FAILURE', ...o })

test('a PR of ours out of draft with failed checks, its worker stopped: wake it on fix-ci', () => {
  const b = box({ issue: '6', pr: '60', job: 'deliver', ready: '' })
  const acts = ciFailed.run(world({ boxes: [b], repo: { prs: [red()] } }))
  const a = acts[0]
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.line, fixLine(60, red().headOid))
  assert.equal(a.once, `ci-failed:example-org/app#60@${red().headOid}`)
})

test('once per head: the wake log stops a second wake for the same red head', () => {
  const b = box({ issue: '6', pr: '60', job: 'deliver' })
  const wakes = new MemoryWakeLog([`ci-failed:example-org/app#60@${red().headOid}`])
  assert.deepEqual(ciFailed.run(world({ wakes, boxes: [b], repo: { prs: [red()] } })), [])
})

test('not: a draft (stuck-drafts), green or pending, someone else’s PR, the agent working, a held box, paused', () => {
  const b = box({ issue: '6', pr: '60', job: 'deliver' })
  const none = (prs: ReturnType<typeof pr>[], boxes = [b]) =>
    assert.deepEqual(ciFailed.run(world({ boxes, repo: { prs } })), [])
  none([red({ isDraft: true })])
  none([red({ ci: 'SUCCESS' })])
  none([red({ ci: 'PENDING' })])
  none([red({ author: 'a-contributor' })])
  none([red({ labels: ['status/paused'] })])
  none(
    [red()],
    [box({ issue: '6', pr: '60', job: 'deliver' }, { state: 'running', agent: 'working' })],
  )
  none([red()], [box({ issue: '6', pr: '60', job: 'deliver', blocked: '' })])
})

test('ERROR counts as failed; no box: the loop is told to launch fix-ci', () => {
  const acts = ciFailed.run(world({ repo: { prs: [red({ ci: 'ERROR' })] } }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})
