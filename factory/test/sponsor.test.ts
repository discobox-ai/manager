// Who sponsors an issue's work (owner, 2026-12-11): an assignee who put
// status/ready on it, or a test-only issue; the bot never sponsors.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QueueIssue } from '../src/github.ts'
import type { Candidate } from '../src/next.ts'
import { blocked } from '../src/next.ts'
import { readyLaunch } from '../src/rules/ready-launch.ts'
import { TEST_ONLY, sponsorOf, unsponsored } from '../src/sponsor.ts'
import { NORM_REPORT } from '../src/github.ts'
import { sponsorCount, waitingForSponsor } from '../src/rules/sponsor-count.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { APP, SPONSORED, config, issue, world } from './helpers.ts'

const BOT = 'the-bot'
const at = (n: number) => `2026-12-1${n}T00:00:00Z`

test('the sponsor is the assignee who put the newest status/ready on', () => {
  const byDev = { label: 'status/ready', at: at(0), by: 'a-dev' }
  const i = { labels: ['status/ready'], assignees: ['a-dev'], labelEvents: [byDev] }
  assert.equal(sponsorOf(i, BOT), 'a-dev')
  assert.equal(unsponsored(i, BOT), undefined)
  // Someone not assigned made it ready.
  assert.match(
    unsponsored({ ...i, assignees: ['someone-else'] }, BOT) ?? '',
    /not put on by one of its assignees/,
  )
  // Nobody assigned.
  assert.match(unsponsored({ ...i, assignees: [] }, BOT) ?? '', /no one is assigned/)
  // The bot alone never sponsors, even assigned; putting ready back on
  // after a person did keeps that person's sponsorship.
  const byBot = { label: 'status/ready', at: at(1), by: BOT }
  assert.ok(unsponsored({ ...i, assignees: [BOT], labelEvents: [byBot] }, BOT))
  assert.equal(sponsorOf({ ...i, labelEvents: [byDev, byBot] }, BOT), 'a-dev')
  // An event with no actor sponsors nothing.
  assert.ok(unsponsored({ ...i, labelEvents: [{ label: 'status/ready', at: at(0) }] }, BOT))
})

test('test-only work needs no sponsor', () => {
  assert.equal(unsponsored({ labels: ['status/ready', TEST_ONLY] }, BOT), undefined)
})

test('a bug the bot observed and filed needs no sponsor; a feature or a reported one does', () => {
  const bug = { labels: ['status/ready', 'type/bug'], author: BOT, assignees: [] }
  assert.equal(unsponsored(bug, BOT), undefined)
  // Norm filed it from someone's report: not the factory's own observation.
  assert.ok(unsponsored({ ...bug, fromReport: true }, BOT))
  assert.ok(unsponsored({ ...bug, body: 'x\n\nFiled by Norm from a report on X.' }, BOT))
  // A person filed it, or it isn't a bug.
  assert.ok(unsponsored({ ...bug, author: 'a-dev' }, BOT))
  assert.ok(unsponsored({ ...bug, labels: ['status/ready', 'type/feature'] }, BOT))
})

test('the open-issues read marks an issue Norm filed from a report', () => {
  assert.match('…\n\nFiled by Norm from a report on X.', NORM_REPORT)
  assert.doesNotMatch('Found while working on #12.', NORM_REPORT)
})

test('launch next and ready-launch skip an unsponsored ready issue', () => {
  const c = config((c) => (c.github.forkOwner = BOT))
  const q: QueueIssue = {
    repo: APP,
    number: 9,
    title: 'i',
    author: 'x',
    createdAt: at(0),
    labels: ['status/ready'],
    milestone: '',
    body: '',
    labelEvents: [{ label: 'status/ready', at: at(0), by: BOT }],
  }
  const cand: Candidate = { kind: 'ready', issue: q, key: [], why: '' }
  assert.match(
    blocked(cand, { config: c, boxes: [], triageFull: false }) ?? '',
    /no one is assigned/,
  )
  const unsponsoredIssue = issue({
    number: 9,
    labels: ['status/ready'],
    labelEvents: q.labelEvents,
  })
  assert.deepEqual(readyLaunch.run(world({ config: c, repo: { issues: [unsponsoredIssue] } })), [])
  const testOnly = { ...unsponsoredIssue, labels: ['status/ready', TEST_ONLY] }
  assert.equal(readyLaunch.run(world({ config: c, repo: { issues: [testOnly] } })).length, 1)
})

test('sponsor-count: once a day after 16:00 UTC, the number of triaged and unsponsored ready issues', () => {
  const c = config((c) => (c.github.forkOwner = BOT))
  const issues = [
    issue({ number: 1, labels: ['status/triaged'] }),
    issue({ number: 2, labels: ['status/triaged', 'tracking'] }),
    issue({
      number: 3,
      labels: ['status/ready'],
      labelEvents: [{ label: 'status/ready', at: at(0), by: BOT }],
    }),
    issue({ number: 4, labels: ['status/ready'], ...SPONSORED }),
    issue({ number: 5, labels: ['status/in-progress'] }),
  ]
  const morning = world({ config: c, now: new Date('2026-12-11T15:00:00Z'), repo: { issues } })
  assert.deepEqual(sponsorCount.run(morning), [])
  const evening = world({ config: c, now: new Date('2026-12-11T17:00:00Z'), repo: { issues } })
  assert.equal(waitingForSponsor(evening), 2)
  const [a, ...rest] = sponsorCount.run(evening)
  assert.deepEqual(rest, [])
  assert.ok(a?.kind === 'notify')
  assert.match(a.text, /2 triaged issues/)
  assert.equal(a.once, 'sponsor-count:2026-12-11')
  const posted = world({
    config: c,
    now: new Date('2026-12-11T18:00:00Z'),
    wakes: new MemoryWakeLog([a.once]),
    repo: { issues },
  })
  assert.deepEqual(sponsorCount.run(posted), [])
})

test('a flaky test fix needs no sponsor (owner, 2026-12-16)', () => {
  assert.equal(unsponsored({ labels: ['status/ready', 'type/flake'] }, BOT), undefined)
})
