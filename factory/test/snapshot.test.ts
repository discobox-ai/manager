import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SNAPSHOT_QUERY,
  gist,
  parseSnapItems,
  renderSnapshot,
  snapBoxes,
  snapshotQuery,
} from '../src/snapshot.ts'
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

test('with the project the source, "in review" is the project Status, labels only for an item not in it', () => {
  const p = { owner: 'example-org', number: 5 }
  const item = (status: string) => ({
    id: 'node',
    projectItems: {
      nodes: [
        {
          id: 'other',
          project: { number: 7, owner: { login: 'example-org' } },
          fieldValueByName: { name: 'In review' },
        },
        {
          id: 'it',
          project: { number: 5, owner: { login: 'example-org' } },
          fieldValueByName: { name: status },
        },
      ],
    },
  })
  const nodes = JSON.parse(readFixture('graphql-search.json')).data.search.nodes as Record<
    string,
    any
  >[]
  const pr = (n: number) => nodes.find((x) => x.number === n)!
  // #53 carries status/in-review but the project says In progress; #50 (open
  // here) has no label but is In review there; #52 isn't in the project.
  Object.assign(pr(53), item('In progress'))
  Object.assign(pr(50), { state: 'OPEN' }, item('In review'))
  Object.assign(pr(52), {
    state: 'OPEN',
    id: 'n52',
    labels: { nodes: [{ name: 'status/in-review' }] },
  })
  const items = parseSnapItems(nodes, p)
  assert.equal(items.find((i) => i.number === 53)?.projectStatus, 'In progress')
  assert.equal(items.find((i) => i.number === 52)?.projectItemId, undefined)
  const waiting = (source: 'labels' | 'project') =>
    renderSnapshot({
      items,
      boxes: [],
      since: '2026-11-29T12:00:00Z',
      now: 'b',
      owner: 'the-owner',
      source,
    })
      .split('(In review):\n')[1]!
      .split('\n\n')[0]!
      .split('\n')
      .filter((l) => l.startsWith('- '))
      .map((l) => l.split(' ')[1])
  assert.deepEqual(waiting('project'), ['app#50', 'app#52'])
  assert.deepEqual(waiting('labels'), ['app#52', 'app#53'])
})

test('the snapshot query asks for project items only when the project is read', () => {
  assert.doesNotMatch(snapshotQuery(), /projectItems/)
  assert.equal(SNAPSHOT_QUERY, snapshotQuery())
  const q = snapshotQuery({ owner: 'example-org', number: 5, events: true })
  assert.equal(q.match(/projectItems/g)?.length, 2)
  assert.doesNotMatch(q, /PROJECT_V2_ITEM_STATUS_CHANGED_EVENT/)
})
