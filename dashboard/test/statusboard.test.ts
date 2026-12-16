import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  describe as describeFilter,
  formatFilter,
  isEmpty,
  matches,
  parseFilter,
} from '../public/statusboard-filter.js'
import {
  ageOf,
  blockersOf,
  buildTree,
  type BoardData,
  type BoardIssue,
  type BoardPr,
  computeBoard,
  groupOf,
  stageOf,
  statusOf,
  statusSince,
} from '../app/statusboard.ts'

const BOT = 'the-bot'
const OWNER = 'the-owner'
const NOW = Date.parse('2026-12-12T00:00:00Z')

const iss = (over: Partial<BoardIssue> = {}): BoardIssue => ({
  repo: 'org/app',
  number: 1,
  title: 'an issue',
  url: 'https://example.invalid/1',
  author: BOT,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
  assignees: [],
  labels: [],
  labelled: [],
  comments: [],
  ...over,
})
const pr = (over: Partial<BoardPr> = {}): BoardPr => ({
  repo: 'org/app',
  number: 10,
  title: 'a PR',
  url: 'https://example.invalid/10',
  author: BOT,
  createdAt: '2026-12-09T00:00:00Z',
  updatedAt: '2026-12-11T00:00:00Z',
  draft: false,
  mergeable: 'MERGEABLE',
  head: 'abcdef1234567',
  body: 'Closes #1',
  assignees: [],
  labels: [],
  closes: [1],
  ci: 'SUCCESS',
  approvals: [],
  comments: [],
  ...over,
})
const data = (issues: BoardIssue[], prs: BoardPr[] = []): BoardData => ({
  collectedAt: '2026-12-12T00:00:00Z',
  repos: ['org/app', 'org/lib'],
  owners: [OWNER],
  bot: BOT,
  issues,
  prs,
})

describe('statusOf and its group', () => {
  it('reads the most telling status label, tracking, or none', () => {
    assert.equal(statusOf(['status/in-progress', 'status/needs-input']), 'needs-input')
    assert.equal(statusOf(['status/blocked', 'type/bug']), 'blocked')
    assert.equal(statusOf(['tracking']), 'tracking')
    assert.equal(statusOf(['type/bug']), 'unknown')
    assert.equal(groupOf('needs-decision'), 'owner')
    assert.equal(groupOf('waiting-external'), 'blocked')
    assert.equal(groupOf('triaged'), 'sponsor')
    assert.equal(groupOf('paused'), 'parked')
    assert.equal(groupOf('unknown'), 'unknown')
  })
  it('dates a status from when its label last went on, else the last update', () => {
    const labelled = [
      { label: 'status/blocked', at: '2026-12-02T00:00:00Z' },
      { label: 'status/blocked', at: '2026-12-05T00:00:00Z' },
    ]
    assert.equal(statusSince(iss({ labels: ['status/blocked'], labelled })), '2026-12-05T00:00:00Z')
    assert.equal(statusSince(iss({ labels: ['status/ready'], labelled })), '2026-12-10T00:00:00Z')
    assert.equal(statusSince(iss({ labels: [] })), '2026-12-01T00:00:00Z')
    assert.equal(ageOf(5), 'd1')
    assert.equal(ageOf(200), 'w4')
    assert.equal(ageOf(2000), 'old')
  })
})

describe('blockersOf', () => {
  it('names what the newest blocking comment names, not the issue itself', () => {
    const comments = [
      { author: BOT, at: '1', body: 'Blocked on #5.' },
      { author: BOT, at: '2', body: 'Still blocked: waits on #7 and org/lib#3, after #1.' },
      { author: OWNER, at: '3', body: 'thanks' },
    ]
    assert.deepEqual(blockersOf(iss({ comments })), ['#7', 'lib#3'])
    assert.deepEqual(blockersOf(iss({ comments: [] })), [])
  })
})

describe('stageOf', () => {
  const d = data([iss({ assignees: ['a-sponsor'] })])
  it('walks the stages in order', () => {
    assert.equal(stageOf(pr({ author: 'someone' }), d), 'outside')
    assert.equal(stageOf(pr({ draft: true }), d), 'draft')
    assert.equal(stageOf(pr({ mergeable: 'CONFLICTING' }), d), 'conflicting')
    assert.equal(stageOf(pr({ ci: 'FAILURE' }), d), 'ci-failing')
    assert.equal(stageOf(pr({ ci: 'PENDING' }), d), 'ci-running')
    assert.equal(stageOf(pr(), d), 'checking')
    assert.equal(stageOf(pr({ ci: null }), d), 'checking')
  })
  it('reads the Process check and Merge score for the head only', () => {
    const missing = { author: BOT, at: '1', body: '**Process check: missing** at `abcdef1234567`' }
    assert.equal(stageOf(pr({ comments: [missing] }), d), 'process-missing')
    const old = { author: BOT, at: '1', body: '**Process check: missing** at `0000000`' }
    assert.equal(stageOf(pr({ comments: [old] }), d), 'checking')
    const low = { author: BOT, at: '2', body: '**Merge score** at `abcdef1`: **77/100 · fix**' }
    assert.equal(stageOf(pr({ comments: [low] }), d), 'score-low')
    const forged = { author: 'someone', at: '2', body: low.body }
    assert.equal(stageOf(pr({ comments: [forged] }), d), 'checking')
  })
  it('counts a former bot login as the bot while it is listed (owner, 2026-12-16)', () => {
    const moved = { ...d, bot: ['the-new-bot', BOT] }
    const low = { author: BOT, at: '2', body: '**Merge score** at `abcdef1`: **77/100 · fix**' }
    assert.equal(stageOf(pr({ comments: [low] }), moved), 'score-low')
    assert.equal(stageOf(pr({ author: 'the-new-bot' }), moved), 'checking')
    assert.equal(stageOf(pr(), { ...d, bot: 'the-new-bot' }), 'outside')
  })
  it('in review by its label; approved by an owner or a sponsor at the head', () => {
    assert.equal(stageOf(pr({ labels: ['status/in-review'] }), d), 'in-review')
    const at = (by: string, sha = 'abcdef1234567') => [{ by, at: sha }]
    assert.equal(stageOf(pr({ approvals: at(OWNER) }), d), 'approved')
    assert.equal(stageOf(pr({ approvals: at('a-sponsor') }), d), 'approved')
    assert.equal(stageOf(pr({ approvals: at('someone') }), d), 'checking')
    assert.equal(stageOf(pr({ approvals: at(OWNER, 'old') }), d), 'checking')
  })
})

describe('computeBoard', () => {
  it('counts the tiles, the per-repository groups and the PR stages', () => {
    const d = data(
      [
        iss({ number: 1, labels: ['status/needs-input'] }),
        iss({ number: 2, labels: ['status/blocked'] }),
        iss({ number: 3, labels: ['status/waiting-external'] }),
        iss({ number: 4, labels: ['status/in-progress'] }),
        iss({ number: 5, labels: ['status/triaged'], repo: 'org/lib' }),
        iss({ number: 6, labels: [] }),
        iss({ number: 7, labels: ['tracking'] }),
      ],
      [
        pr({ number: 20, labels: ['status/in-review'] }),
        pr({ number: 21, closes: [2], body: '', labels: ['status/blocked'] }),
        pr({ number: 22, draft: true, closes: [4], body: '' }),
      ],
    )
    const b = computeBoard(d, NOW)
    assert.deepEqual(b.tiles, {
      owner: 2,
      ready: 1,
      blocked: 2,
      progress: 1,
      sponsor: 1,
      unknown: 1,
    })
    const app = b.byRepo.find((r) => r.repo === 'org/app')!
    assert.equal(app.total, 6)
    assert.equal(app.counts.blocked, 2)
    assert.equal(app.counts.parked, 1)
    assert.equal(b.byRepo[0]!.repo, 'org/app')
    const stages = Object.fromEntries(b.stages.map((s) => [s.stage, s.count]))
    assert.equal(stages['in-review'], 1)
    assert.equal(stages.draft, 1)
    // a PR shows its issue's waiting status, else in progress, or in review
    const status = Object.fromEntries(b.prs.map((p) => [p.number, p.status]))
    assert.deepEqual(status, { 20: 'in-review', 21: 'blocked', 22: 'in-progress' })
    assert.ok(b.issues.find((i) => i.number === 2)!.blockers)
    assert.equal(b.ages.find((a) => a.group === 'owner')!.total, 1)
  })
})

describe('buildTree', () => {
  const blocked = (number: number, body: string, repo = 'org/app') =>
    iss({ number, repo, labels: ['status/blocked'], comments: [{ author: BOT, at: '1', body }] })
  it('roots block others and wait on nothing open; children nest; counts are distinct', () => {
    const d = data([
      iss({ number: 1, labels: ['status/in-progress'] }),
      blocked(2, 'Blocked on #1.'),
      blocked(3, 'Waits on #2 and #1.'),
      blocked(4, 'Blocked until #3 merges.'),
      iss({ number: 9, labels: ['status/triaged'] }),
    ])
    const t = buildTree(d)
    assert.deepEqual(
      t.roots.map((r) => [r.key, r.unblocks]),
      [['org/app#1', 3]],
    )
    const one = t.roots[0]!
    assert.deepEqual(
      one.children.map((c) => c.key),
      ['org/app#2', 'org/app#3'],
    )
    // #3 also hangs under #2: shown again there, but counted once
    assert.equal(one.children[0]!.children[0]!.key, 'org/app#3')
    assert.equal(t.unrelated, 1)
    assert.deepEqual(t.cycles, [])
  })
  it('marks a ref that is no longer open as a stale block, and a ref outside as outside', () => {
    const t = buildTree(data([blocked(2, 'Blocked on #50 and other/x#3.')]))
    const byKey = Object.fromEntries(t.roots.map((r) => [r.key, r]))
    assert.equal(byKey['org/app#50']!.state, 'closed')
    assert.equal(byKey['other/x#3']!.state, 'outside')
    assert.equal(byKey['org/app#50']!.unblocks, 1)
  })
  it('a blocker that is itself blocked only on closed items is still a root', () => {
    const t = buildTree(data([blocked(2, 'Blocked on #50.'), blocked(3, 'Blocked on #2.')]))
    assert.deepEqual(
      t.roots.map((r) => r.key),
      ['org/app#50', 'org/app#2'],
    )
    assert.equal(t.roots[0]!.unblocks, 2)
  })
  it('a cycle with no root is listed once, and the walk ends', () => {
    const t = buildTree(data([blocked(2, 'Blocked on #3.'), blocked(3, 'Blocked on #2.')]))
    assert.deepEqual(t.roots, [])
    assert.equal(t.cycles.length, 1)
    const c = t.cycles[0]!
    assert.equal(c.children[0]!.children[0]!.repeat, true)
  })
  it('names the open PRs for a blocker, and lists blocked issues that name nothing', () => {
    const t = buildTree(
      data(
        [
          iss({ number: 1, labels: ['status/in-progress'] }),
          blocked(2, 'Blocked on #1.'),
          blocked(5, 'blocked, see the thread'),
        ],
        [pr({ number: 20, closes: [1] })],
      ),
    )
    assert.deepEqual(
      t.roots[0]!.prs.map((p) => p.number),
      [20],
    )
    assert.deepEqual(
      t.unnamed.map((i) => i.number),
      [5],
    )
  })
})

describe('the filter (public/statusboard-filter.js)', () => {
  it('round-trips through the URL hash, keeping known keys only', () => {
    const f = parseFilter('#kind=issue&repo=org%2Fapp&group=blocked&bogus=1')
    assert.deepEqual(f, { kind: 'issue', repo: 'org/app', group: 'blocked' })
    assert.equal(formatFilter(f), '#kind=issue&repo=org%2Fapp&group=blocked')
    assert.equal(formatFilter({}), '')
    assert.equal(isEmpty(parseFilter('')), true)
  })
  it('matches every key it names, tiles by membership', () => {
    const row = { kind: 'issue', repo: 'org/app', group: 'blocked', age: 'w4', tiles: 'blocked' }
    assert.equal(matches(row, { kind: 'issue', group: 'blocked' }), true)
    assert.equal(matches(row, { kind: 'issue', group: 'blocked', age: 'd1' }), false)
    assert.equal(matches(row, { tile: 'blocked' }), true)
    assert.equal(matches(row, { tile: 'owner' }), false)
    assert.equal(
      matches({ kind: 'pr', stage: 'draft', tiles: '' }, { kind: 'pr', stage: 'draft' }),
      true,
    )
  })
  it('says what it shows, in the page’s words', () => {
    const names = { group: { blocked: 'blocked' }, age: { w4: '1 to 4 weeks' } }
    assert.equal(
      describeFilter(parseFilter('#kind=issue&repo=org/app&group=blocked&age=w4'), names),
      'issues · in app · blocked · in that status 1 to 4 weeks',
    )
  })
  it('matches what the page tags its items with', () => {
    const b = computeBoard(
      data(
        [iss({ number: 1, labels: ['status/needs-input'] })],
        [pr({ number: 20, labels: ['status/in-review'] })],
      ),
      NOW,
    )
    const tagged = (x: {
      kind: string
      repo: string
      group: string
      tiles: string[]
      stage?: string
    }) => ({
      kind: x.kind,
      repo: x.repo,
      group: x.group,
      stage: x.stage ?? '',
      tiles: x.tiles.join(' '),
    })
    const all = [...b.issues, ...b.prs].map(tagged)
    assert.equal(all.filter((r) => matches(r, { tile: 'owner' })).length, 2)
    assert.equal(all.filter((r) => matches(r, { kind: 'pr', stage: 'in-review' })).length, 1)
  })
})
