import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockersOf, parseBlockers } from '../src/github.ts'
import { blockerDone, parseBlockedOn } from '../src/rules/blocker-done.ts'
import { APP, box, issue, pr, world } from './helpers.ts'

test('the newest blocking comment names the blockers, this repository only', () => {
  const data = {
    repository: {
      v2221: {
        comments: {
          nodes: [
            { body: 'Blocked on #10.', createdAt: '1' },
            {
              body: 'ADR #2227 is merged. Phase 1 (#2220) is being delivered; this stays blocked until it merges. Also other/repo#5 and #2221.',
              createdAt: '2',
            },
            { body: 'An unrelated note about #99.', createdAt: '3' },
          ],
        },
      },
    },
  }
  assert.deepEqual(parseBlockers(data, APP).get(2221), [2220, 2227])
})

test('a blocked issue whose named blockers all closed is flagged for the loop at once (owner, 2026-12-10, Rex phase 2)', () => {
  const blocked = issue({ number: 2221, labels: ['status/blocked'] })
  blocked.blockers = [2220, 2227]
  const [a, ...rest] = blockerDone.run(world({ repo: { issues: [blocked] } }))
  assert.deepEqual(rest, [])
  assert.ok(a?.kind === 'flag')
  assert.match(a.what, /#2220, #2227/)
})

test('one blocker still open, or none named, keeps it blocked', () => {
  const blocked = issue({ number: 2222, labels: ['status/blocked'] })
  blocked.blockers = [2221, 2227]
  const open = issue({ number: 2221, labels: ['status/ready'] })
  assert.deepEqual(blockerDone.run(world({ repo: { issues: [blocked, open] } })), [])
  const byPr = issue({ number: 2223, labels: ['status/blocked'] })
  byPr.blockers = [100]
  assert.deepEqual(
    blockerDone.run(world({ repo: { issues: [byPr], prs: [pr({ number: 100 })] } })),
    [],
  )
  const none = issue({ number: 2224, labels: ['status/blocked'] })
  assert.deepEqual(blockerDone.run(world({ repo: { issues: [none] } })), [])
})

test("the issue's own open PR isn't a blocker: #2362's comment named #2381, its own PR (2026-12-12)", () => {
  const blocked = issue({ number: 2362, labels: ['status/blocked'] })
  blocked.blockers = [2270, 2381]
  const own = pr({ number: 2381, closes: [{ number: 2362, state: 'OPEN', labels: [] }] })
  const [a] = blockerDone.run(world({ repo: { issues: [blocked], prs: [own] } }))
  assert.equal(a?.kind, 'flag')
  // another open PR still blocks
  const other = pr({ number: 2381, closes: [] })
  assert.deepEqual(blockerDone.run(world({ repo: { issues: [blocked], prs: [other] } })), [])
})

test('a box tagged blocked-on whose refs all closed is flagged to wake; one still open keeps it quiet (owner, 2026-12-12)', () => {
  const b = box({ issue: '5', job: 'deliver', blocked: 'ssh-mitm', 'blocked-on': '2411' })
  const open2411 = pr({ number: 2411 })
  assert.deepEqual(blockerDone.run(world({ boxes: [b], repo: { prs: [open2411] } })), [])
  const [a] = blockerDone.run(world({ boxes: [b], repo: { prs: [] } }))
  assert.equal(a?.kind, 'flag')
  assert.match(a?.kind === 'flag' ? a.what : '', /blocked-on 2411/)
  // a ref in a repository the manager doesn't watch keeps it quiet
  const elsewhere = box({ issue: '5', job: 'deliver', 'blocked-on': 'other#9' })
  assert.deepEqual(blockerDone.run(world({ boxes: [elsewhere] })), [])
})

test('parseBlockedOn: bare numbers are the box repo, name#N is the same owner, owner/name#N as given', () => {
  assert.deepEqual(parseBlockedOn('2411, vm#123,other-org/x#4,junk', 'discobox-ai/discobox'), [
    { repo: 'discobox-ai/discobox', number: 2411 },
    { repo: 'discobox-ai/vm', number: 123 },
    { repo: 'other-org/x', number: 4 },
  ])
})

test('a short name#N names that repository, never the comment own one (2026-12-12, vm#294)', () => {
  const data = {
    repository: {
      v10: {
        comments: {
          nodes: [
            {
              body: 'Blocked on vm#294, discobox#12, example-org/app#13 and #14 (and other/x#15).',
              createdAt: '1',
            },
          ],
        },
      },
    },
  }
  assert.deepEqual(parseBlockers(data, APP).get(10), [13, 14])
  assert.deepEqual(
    blockersOf([{ author: 'b', at: '1', body: 'Blocked on vm#294 and #7.' }], 10, APP),
    [7],
  )
})

test('blocked-on refs are separated by spaces; older comma tags still read (2026-12-28)', () => {
  const want = [
    { repo: 'discobox-ai/discobox', number: 2411 },
    { repo: 'discobox-ai/vm', number: 123 },
  ]
  assert.deepEqual(parseBlockedOn('2411 vm#123', 'discobox-ai/discobox'), want)
  assert.deepEqual(parseBlockedOn('2411,vm#123', 'discobox-ai/discobox'), want)
})
