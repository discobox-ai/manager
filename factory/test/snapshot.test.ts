import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gist, parseSnapItems, renderSnapshot, snapBoxes } from '../src/snapshot.ts'
import { fixtureBoxes, readFixture } from './helpers.ts'

const items = () => parseSnapItems(JSON.parse(readFixture('graphql-search.json')).data.search.nodes)

test("the snapshot is scripts/hourly-snapshot's, line for line (Norm's skill reads it)", () => {
  // snapshot.md is the old jq program's output over the same fixtures.
  const got = renderSnapshot({
    items: items(),
    boxes: snapBoxes(fixtureBoxes()),
    since: '2026-11-29T12:00:00Z',
    now: '2026-11-29T13:00:00Z',
    owner: 'the-owner',
  })
  assert.equal(got, readFixture('snapshot.md'))
})

test('private repositories never show', () => {
  assert.ok(items().some((i) => i.isPrivate))
  const got = renderSnapshot({
    items: items(),
    boxes: [],
    since: '2026-11-29T12:00:00Z',
    now: '2026-11-29T13:00:00Z',
    owner: 'the-owner',
  })
  assert.doesNotMatch(got, /secret|Private, never shown/)
})

test('the gist drops links, box addresses and code, and an empty body is no gist', () => {
  assert.equal(gist(''), '')
  assert.equal(
    gist('See https://x.y/z and sbx_abc1 at discobox:///sbx_abc1.\n```\ncode\n```'),
    '\n  > See and at ',
  )
  // jq split "" into [] and failed the whole snapshot on an empty body.
})

test('a quiet hour by hand says so; stuck boxes are listed without ids', () => {
  const boxes = snapBoxes(fixtureBoxes())
  boxes.push({ job: 'deliver', repo: 'app', issue: '9', state: 'stopped', status: 'needs-input' })
  const got = renderSnapshot({ items: [], boxes, since: 'a', now: 'b', owner: 'the-owner' })
  assert.match(got, /Nothing by hand this hour\./)
  assert.match(got, /\nStuck waiting on someone:\n- deliver app#9: needs-input\n$/)
  assert.doesNotMatch(got, /sbx_/)
})
