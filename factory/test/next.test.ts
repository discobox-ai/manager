// factory launch next: the Next up order (docs/labels.md), the skill each
// issue gets (docs/gates.md, `status/ready` and a free slot), and what
// holds a candidate back.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Config } from '../src/config.ts'
import type { Queue, QueueIssue } from '../src/github.ts'
import type { Candidate } from '../src/next.ts'
import {
  STATUS_LABELS,
  TYPE_LABELS,
  blocked,
  groupOf,
  missingLabels,
  rank,
  route,
  triageAction,
  verdictNext,
} from '../src/next.ts'
import { APP, SPONSORED, box, config, detail } from './helpers.ts'

const TOOLS = 'example-org/tools'

let n = 0
function qi(labels: string[], over: Partial<QueueIssue> = {}): QueueIssue {
  n++
  return {
    repo: APP,
    number: n,
    title: `issue ${n}`,
    author: 'the-owner',
    createdAt: '2026-11-20T00:00:00Z',
    labels,
    milestone: '',
    body: '',
    ...SPONSORED,
    ...over,
  }
}

const queue = (issues: QueueIssue[], repo = APP, labels = [...STATUS_LABELS, ...TYPE_LABELS]) =>
  ({ repo, labels, issues: issues.map((i) => ({ ...i, repo })) }) satisfies Queue

const order = (qs: Queue[], c: Config = config()) =>
  rank(qs, c).map((x) => `${x.kind} ${x.issue.repo.split('/')[1]}#${x.issue.number}`)

const ready = (...l: string[]) => ['status/ready', ...l]

test('Next up: blockers, then the release milestone, the next release, the rest', () => {
  const c = config((c) => {
    c.release.milestone = 'v1.0'
    c.release.next = 'v1.1'
    c.release.alsoIn = ['example-org/tools#4']
  })
  const rest = qi(ready('priority/critical'), { number: 1 })
  const next = qi(ready(), { number: 2, milestone: 'v1.1' })
  const mile = qi(ready('priority/low'), { number: 3, milestone: 'v1.0' })
  const flake = qi(ready('type/flake'), { number: 5 })
  const finding = qi(ready(), {
    number: 6,
    body: 'Filed from discobox-ai/release-validation#7.',
  })
  const tools = qi(ready(), { number: 4 })
  assert.deepEqual(order([queue([rest, next, mile, flake, finding]), queue([tools], TOOLS)], c), [
    'ready app#5',
    'ready app#6',
    'ready app#3',
    'ready tools#4',
    'ready app#2',
    'ready app#1',
  ])
})

test('Next up: focus ranks above blockers (manager.yaml focus)', () => {
  const c = config((c) => (c.focus = ['app#9']))
  const flake = qi(ready('type/flake', 'priority/critical'), { number: 8 })
  const focus = qi(ready('priority/low'), { number: 9 })
  assert.deepEqual(order([queue([flake, focus])], c), ['ready app#9', 'ready app#8'])
})

test('Next up: within a group by priority, then oldest first', () => {
  const issues = [
    qi(ready('priority/low'), { number: 1 }),
    qi(ready(), { number: 2 }),
    qi(ready('priority/high'), { number: 3, createdAt: '2026-11-25T00:00:00Z' }),
    qi(ready('priority/high'), { number: 4, createdAt: '2026-11-21T00:00:00Z' }),
    qi(ready('priority/medium'), { number: 5 }),
    qi(ready('priority/critical'), { number: 6 }),
  ]
  assert.deepEqual(order([queue(issues)]), [
    'ready app#6',
    'ready app#4',
    'ready app#3',
    'ready app#5',
    'ready app#1',
    'ready app#2',
  ])
})

test('a ready issue starts in its group, and says which', () => {
  const c = config((c) => (c.release.milestone = 'v1.0'))
  assert.equal(groupOf(qi(ready('type/flake')), c).name, 'blocker: type/flake')
  assert.equal(groupOf(qi(ready(), { milestone: 'v1.0' }), c).rank, 2)
  // The milestone is release.repo's; another repository's v1.0 isn't it.
  assert.equal(groupOf(qi(ready(), { milestone: 'v1.0', repo: TOOLS }), c).rank, 4)
  // A release-validation issue itself is not a finding.
  const own = qi(ready(), { repo: 'example-org/release-validation', body: 'release-validation#1' })
  assert.equal(groupOf(own, c).rank, 4)
})

test('triage: new issues first, a reported flake first among them, then newest', () => {
  const issues = [
    qi(ready('priority/critical'), { number: 1 }),
    qi([], { number: 2, createdAt: '2026-11-21T00:00:00Z' }),
    qi([], { number: 3, createdAt: '2026-11-25T00:00:00Z' }),
    qi(['type/flake'], { number: 4, createdAt: '2026-11-05T00:00:00Z' }),
    qi(['priority/high'], { number: 5, createdAt: '2026-11-06T00:00:00Z' }),
  ]
  assert.deepEqual(order([queue(issues)]), [
    'triage app#4',
    'triage app#5',
    'triage app#3',
    'triage app#2',
    'ready app#1',
  ])
})

test('triage: the untriaged backlog (before 2026-11-04) waits behind every ready issue', () => {
  const issues = [
    qi([], { number: 1, createdAt: '2026-10-01T00:00:00Z' }),
    qi(ready(), { number: 2 }),
  ]
  assert.deepEqual(order([queue(issues)]), ['ready app#2', 'triage app#1'])
})

test('triage: not in a repository that is not migrated; a `Flaky: ` report is triaged like any other (owner, 2026-12-11)', () => {
  const partial = queue([qi([])], TOOLS, ['status/ready'])
  assert.deepEqual(order([partial]), [])
  assert.ok(missingLabels(partial).includes('type/flake'))
  assert.equal(order([queue([qi([], { title: 'Flaky: TestX' })])]).length, 1)
})

test('other statuses are never picked', () => {
  const issues = ['status/in-progress', 'status/blocked', 'status/triaged', 'status/in-review'].map(
    (s) => qi([s]),
  )
  assert.deepEqual(order([queue(issues)]), [])
})

// ------------------------------------------------------------------- blocked

const cand = (kind: Candidate['kind'], issue: QueueIssue): Candidate => ({
  kind,
  issue,
  key: [],
  why: '',
})

test('an issue a live box holds is never relaunched', () => {
  const i = qi(ready(), { number: 5 })
  const opts = { config: config(), triageFull: false }
  const held = blocked(cand('ready', i), {
    ...opts,
    boxes: [box({ job: 'deliver', issue: '5' }, { state: 'suspended' })],
  })
  assert.match(held ?? '', /^held by discobox:\/\/\/sbx_test\w+ \(deliver\)/)
  const archived = [box({ job: 'deliver', issue: '5' }, { state: 'archived' })]
  assert.equal(blocked(cand('ready', i), { ...opts, boxes: archived }), undefined)
})

test('paused: only pausedExcept issues; triage waits while triageMax is reached', () => {
  const c = config((c) => {
    c.workers.paused = true
    c.workers.pausedExcept = [5]
  })
  const five = qi(ready(), { number: 5 })
  const six = qi([], { number: 6 })
  assert.equal(blocked(cand('ready', five), { config: c, boxes: [], triageFull: false }), undefined)
  assert.equal(
    blocked(cand('triage', six), { config: c, boxes: [], triageFull: false }),
    'outside workers.pausedExcept',
  )
  assert.equal(
    blocked(cand('triage', six), { config: config(), boxes: [], triageFull: true }),
    'workers.triageMax reached',
  )
})

test('an unsponsored ready issue waits, unless the owner said it goes (--owner-go)', () => {
  const i = qi(['status/ready'], { number: 7, assignees: [], labelEvents: [] })
  const opts = { config: config(), boxes: [], triageFull: false }
  assert.match(blocked(cand('ready', i), opts) ?? '', /no one is assigned/)
  assert.equal(blocked(cand('ready', i), { ...opts, ownerGo: true }), undefined)
})

// --------------------------------------------------------------------- route

const verdict = (next: string) => ({
  author: 'the-bot',
  at: '2026-11-20T00:00:00Z',
  body: `**Triage:** type/bug · priority/high · size small\n\nCause known.\n\n**Next:** ${next}\n`,
})

const routeOf = (labels: string[], over: Parameters<typeof detail>[0] = {}) =>
  route(cand('ready', qi(labels, { number: 5 })), detail({ number: 5, labels, ...over }))

test('route: untriaged gets triage-issue', () => {
  const r = route(cand('triage', qi([])), detail())
  assert.deepEqual('skill' in r && r.skill, 'triage-issue')
})

test('route: no design question, deliver-issue with its default prompt', () => {
  const r = routeOf(ready(), { comments: [verdict('ready to deliver')] })
  assert.ok('skill' in r)
  assert.equal(r.skill, 'deliver-issue')
  assert.equal(r.prompt, undefined)
  assert.match(r.why, /triage says "ready to deliver"/)
  const none = routeOf(ready())
  assert.ok('skill' in none && none.skill === 'deliver-issue')
  assert.match('why' in none ? none.why : '', /no triage verdict/)
})

test('route: a design question and no ADR: propose-adr', () => {
  for (const next of ['ready to deliver, needs a design first (which store)', 'needs an ADR']) {
    const r = routeOf(ready(), { comments: [verdict(next)] })
    assert.ok('skill' in r && r.skill === 'propose-adr', next)
  }
  const t = routeOf(ready('type/adr'))
  assert.ok('skill' in t && t.skill === 'propose-adr')
})

test('route: adr-fast-track: deliver-issue with the fast-track prompt', () => {
  const r = routeOf(ready('adr-fast-track'), {
    comments: [verdict('ready to deliver, needs a design first')],
  })
  assert.ok('skill' in r)
  assert.equal(r.skill, 'deliver-issue')
  assert.match(r.prompt ?? '', /^Fast track: deliver issue #5 in example-org\/app\./)
})

test('route: an accepted (merged) ADR covers it: deliver-issue', () => {
  const r = routeOf(ready(), {
    comments: [verdict('needs an ADR')],
    refs: [
      {
        repo: APP,
        number: 50,
        state: 'MERGED',
        body: 'Part of #5.',
        files: ['docs/adr/0012-x.md'],
      },
    ],
  })
  assert.ok('skill' in r && r.skill === 'deliver-issue')
  assert.match('why' in r ? r.why : '', /ADR PR app#50 merged/)
})

test('route: an ADR PR still open is not accepted: skip, the owner merges it', () => {
  const r = routeOf(ready(), {
    comments: [verdict('needs an ADR')],
    refs: [
      { repo: APP, number: 51, state: 'OPEN', body: 'Part of #5', files: ['docs/adr/0013-x.md'] },
      // Not an ADR PR: it touches no ADR, or is for #50.
      { repo: APP, number: 52, state: 'MERGED', body: 'Part of #5', files: ['src/a.go'] },
      { repo: APP, number: 53, state: 'MERGED', body: 'Part of #50', files: ['docs/adr/x.md'] },
    ],
  })
  assert.deepEqual(r, { skip: "its ADR PR app#51 is open: the owner's to merge" })
})

test('route: the last triage verdict counts, and a decision since made is no design question', () => {
  const d = detail({
    comments: [verdict('needs an ADR'), verdict('needs a decision between X and Y')],
  })
  assert.equal(verdictNext(d), 'needs a decision between x and y')
  const r = route(cand('ready', qi(ready(), { number: 5 })), d)
  assert.ok('skill' in r && r.skill === 'deliver-issue')
})

test('triageAction reads Next as scripts/apply-triage did', () => {
  const table: [string, string][] = [
    ['needs a decision between a and b (an adr either way)', 'owner'],
    ['needs the version from the reporter', 'reporter'],
    ['needs a windows box', 'platform'],
    ['ready to deliver, needs a design first', 'adr'],
    ['needs a design', 'adr'],
    ['ready to deliver (after #12 merges)', 'blocked'],
    ['ready to deliver once #12 is in, after #12', 'blocked'],
    ['ready to deliver', 'deliver'],
    ['probably adr-worthy', 'adr'],
    ['owner to decide', 'owner'],
    ['waits on upstream', 'blocked'],
    ['it is ready to deliver', 'deliver'],
    ['duplicate of #3', 'review'],
    ['fixed on main by abc123', 'review'],
  ]
  for (const [next, want] of table) assert.equal(triageAction(next), want, next)
})

test('a tracking issue is never picked, for triage or delivery (owner, 2026-11-30)', () => {
  const status = qi(['tracking', 'status/in-progress', 'type/chore'], { number: 70 })
  const epicReady = qi(ready('tracking', 'priority/critical'), { number: 71 })
  const epicNew = qi(['tracking'], { number: 72 })
  const work = qi(ready('priority/low'), { number: 73 })
  assert.deepEqual(order([queue([status, epicReady, epicNew, work])]), ['ready app#73'])
})

test('--owner-go picks its own issue at status/triaged; without it, triaged waits (2026-12-11, #2405)', () => {
  const t = qi(['status/triaged'], { number: 31 })
  const q = [queue([t])]
  assert.deepEqual(order(q), [])
  assert.deepEqual(
    rank(q, config(), { repo: APP, issue: 31 }).map((x) => `${x.kind} ${x.issue.number}`),
    ['ready 31'],
  )
  assert.deepEqual(rank(q, config(), { repo: APP, issue: 99 }), [])
})
