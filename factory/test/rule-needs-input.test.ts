import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describe } from '../src/plan.ts'
import { needsInput } from '../src/rules/needs-input.ts'
import { BOT, box, issue, world } from './helpers.ts'

test('box tagged, issue not labelled: the issue gets status/needs-input in place of its status', () => {
  const b = box({ issue: '5', job: 'deliver', 'needs-input': '' })
  const acts = needsInput.run(
    world({
      boxes: [b],
      repo: { issues: [issue({ number: 5, labels: ['status/in-progress', 'type/bug'] })] },
    }),
  )
  const label = acts.find((a) => a.kind === 'label')
  assert.ok(label?.kind === 'label')
  assert.deepEqual(
    [label.target.type, label.add, label.remove],
    ['issue', ['status/needs-input'], ['status/in-progress']],
  )
  // The topic comment needs the screen: the loop's.
  assert.ok(acts.some((a) => a.kind === 'flag' && /topic/.test(a.what)))
})

test('both agree: nothing', () => {
  const b = box({ issue: '5', job: 'deliver', 'needs-input': '' })
  assert.deepEqual(
    needsInput.run(
      world({
        boxes: [b],
        repo: { issues: [issue({ number: 5, labels: ['status/needs-input'] })] },
      }),
    ),
    [],
  )
})

test('status/needs-decision with a needs-input box: they agree, nothing (f69b833)', () => {
  const b = box({ issue: '5', job: 'deliver', 'needs-input': '' })
  assert.deepEqual(
    needsInput.run(
      world({
        boxes: [b],
        repo: { issues: [issue({ number: 5, labels: ['status/needs-decision'] })] },
      }),
    ),
    [],
  )
})

test('a block or pause the manager set is not overwritten: flagged', () => {
  const b = box({ issue: '5', job: 'deliver', 'needs-input': '' })
  const acts = needsInput.run(
    world({
      boxes: [b],
      repo: { issues: [issue({ number: 5, labels: ['status/blocked'] })] },
    }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('issue labelled, box not tagged: never tagged from here (a tag starts a sleeping box); flagged', () => {
  const b = box({ issue: '5', job: 'deliver' })
  const acts = needsInput.run(
    world({ boxes: [b], repo: { issues: [issue({ number: 5, labels: ['status/needs-input'] })] } }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
  assert.match(describe(acts[0]!), /isn't tagged/)
})

test('a running box with a dialog and no tag: flagged to read its screen', () => {
  const b = box({ issue: '5', job: 'deliver' }, { state: 'running', agent: 'blocked' })
  const acts = needsInput.run(
    world({ boxes: [b], repo: { issues: [issue({ number: 5, labels: ['status/in-progress'] })] } }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('a failed box tagged needs-input: flagged, not labelled', () => {
  const b = box({ issue: '5', job: 'deliver', 'needs-input': '1' }, { display: 'error' })
  const acts = needsInput.run(
    world({ boxes: [b], repo: { issues: [issue({ number: 5, labels: ['status/ready'] })] } }),
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('two tagged boxes on one issue label it once', () => {
  const boxes = [
    box({ issue: '5', job: 'deliver', 'needs-input': '' }),
    box({ issue: '5', job: 'deliver', 'needs-input': '' }),
  ]
  const acts = needsInput.run(
    world({ boxes, repo: { issues: [issue({ number: 5, labels: ['status/in-progress'] })] } }),
  )
  assert.equal(acts.filter((a) => a.kind === 'label').length, 1)
})

test('no box, and the bot asked last on the issue: quiet; a person replied since, or no comment: flagged', () => {
  const asked = { author: BOT, at: '2026-11-29T09:00:00Z' }
  const replied = { author: 'the-owner', at: '2026-11-29T10:00:00Z' }
  const run = (comments: { author: string; at: string }[]) =>
    needsInput.run(
      world({ repo: { issues: [issue({ number: 6, labels: ['status/needs-input'], comments })] } }),
    )
  assert.deepEqual(run([asked]), [])
  assert.match(describe(run([asked, replied])[0]!), /nowhere to be answered/)
  assert.match(describe(run([])[0]!), /nowhere to be answered/)
})

test('a running box with a blocked agent: flagged as a dialog, unless it is tagged blocked (2026-12-17)', () => {
  const run = (tags: Record<string, string>) =>
    needsInput.run(
      world({
        boxes: [
          box({ job: 'deliver', issue: '9', ...tags }, { state: 'running', agent: 'blocked' }),
        ],
      }),
    )
  assert.equal(run({}).length, 1)
  assert.deepEqual(run({ blocked: '' }), [])
})
