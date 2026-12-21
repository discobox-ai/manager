import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VerdictComment } from '../src/github.ts'
import { LABELS } from '../src/labels.ts'
import type { Action } from '../src/plan.ts'
import { triageVerdict } from '../src/rules/triage-verdict.ts'
import { nextOf, parseVerdict, proposedLabels, triageAction, verdictChange } from '../src/triage.ts'
import { BOT, OWNER, box, issue, world } from './helpers.ts'

const REPO_LABELS = [...LABELS.map((l) => l.name), 'area/server', 'area/cli']

const verdictBody = (labels: string, next: string) =>
  `**Triage:** ${labels} · size small\n\n**Reproduced** at \`75d03587\` by the test below.\n\n**Next:** ${next}\n\n<sub>From \`discobox://…\`</sub>`

const verdict = (labels: string, next: string, over: Partial<VerdictComment> = {}) => ({
  author: BOT,
  at: '2026-11-29T10:00:00Z',
  editedAt: '',
  body: verdictBody(labels, next),
  ...over,
})

const triageBox = (n: number, over = {}) =>
  box(
    { issue: String(n), job: 'triage', ready: '' },
    { createdAt: '2026-11-29T09:00:00Z', ...over },
  )

const runOn = (issues: ReturnType<typeof issue>[], boxes = [] as ReturnType<typeof box>[]) =>
  triageVerdict.run(world({ boxes, repo: { labels: REPO_LABELS, issues } }))

const only = <K extends Action['kind']>(acts: Action[], k: K) =>
  acts.filter((a): a is Extract<Action, { kind: K }> => a.kind === k)

test('a verdict: its labels and status/triaged go on (owner, 2026-12-11), and the triage box is retired', () => {
  const b = triageBox(5)
  const acts = runOn(
    [
      issue({
        number: 5,
        labels: ['type/bug'],
        verdict: verdict('type/bug · area/server · priority/medium', 'ready to deliver'),
      }),
    ],
    [b],
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['label', 'retireBox'],
  )
  const [l] = only(acts, 'label')
  assert.deepEqual(l?.add, ['area/server', 'priority/medium', 'status/triaged'])
  assert.deepEqual(l?.remove, [])
  assert.equal(only(acts, 'retireBox')[0]?.box.id, b.id)
})

test('a type/flake is always at least priority/high', () => {
  const acts = runOn([
    issue({
      number: 6,
      verdict: verdict('type/flake · area/cli · priority/low', 'ready to deliver'),
    }),
  ])
  const [l] = only(acts, 'label')
  assert.ok(l?.add.includes('priority/high'))
  assert.ok(!l?.add.includes('priority/low'))
})

test('a verdict replaces the type and priority the issue had, and every other status', () => {
  const acts = runOn([
    issue({
      number: 7,
      labels: ['type/feature', 'priority/low', 'status/blocked'],
      labelEvents: [{ label: 'status/blocked', at: '2026-11-28T00:00:00Z' }],
      verdict: verdict('type/bug · area/cli · priority/high', 'ready to deliver'),
    }),
  ])
  const [l] = only(acts, 'label')
  assert.deepEqual(l?.remove, ['type/feature', 'priority/low', 'status/blocked'])
})

test('an issue a live delivery box holds is never relabelled by a verdict (2026-12-14, #2450)', () => {
  const i = issue({
    number: 10,
    labels: ['status/in-progress'],
    verdict: verdict('type/bug · area/cli · priority/high', 'ready to deliver'),
  })
  assert.deepEqual(only(runOn([i], [box({ issue: '10', job: 'deliver' })]), 'label'), [])
})

test('a wait on the owner is never replaced by a verdict (2026-12-12, #2444)', () => {
  const acts = runOn([
    issue({
      number: 9,
      labels: ['type/bug', 'status/needs-decision'],
      labelEvents: [{ label: 'status/needs-decision', at: '2026-11-28T00:00:00Z' }],
      verdict: verdict('type/bug · area/cli · priority/high', 'ready to deliver'),
    }),
  ])
  assert.deepEqual(only(acts, 'label'), [])
})

test('needs an ADR, by the owner or the bot: triaged for a sponsor, and no fast track (owner, 2026-12-11)', () => {
  for (const author of [OWNER, BOT]) {
    const acts = runOn([
      issue({
        number: 8,
        author,
        verdict: verdict('type/feature · area/server · priority/medium', 'needs an ADR: x or y'),
      }),
    ])
    const [l] = only(acts, 'label')
    assert.ok(!l?.add.includes('adr-fast-track'), author)
    assert.ok(l?.add.includes('status/triaged'), author)
  }
})

test('needs an ADR, from anyone else: no fast track', () => {
  const acts = runOn([
    issue({
      number: 9,
      author: 'a-reporter',
      verdict: verdict('type/feature · priority/medium', 'ready to deliver, needs a design first'),
    }),
  ])
  assert.ok(!only(acts, 'label')[0]?.add.includes('adr-fast-track'))
})

test('needs a decision: status/needs-decision, and the owner is told', () => {
  const acts = runOn([
    issue({
      number: 10,
      verdict: verdict('type/feature · priority/medium', 'needs a decision between X and Y'),
    }),
  ])
  assert.ok(only(acts, 'label')[0]?.add.includes('status/needs-decision'))
  const [t] = only(acts, 'tellOwner')
  assert.match(t?.what ?? '', /decision between x and y/)
})

test('needs details from an outside reporter: status/waiting-external, never needs-input', () => {
  for (const next of [
    'needs the exact command from the reporter',
    'needs `discobox version` output from the reporter',
  ]) {
    const acts = runOn([
      issue({
        number: 11,
        author: 'a-reporter',
        verdict: verdict('type/bug · priority/low', next),
      }),
    ])
    const [l] = only(acts, 'label')
    assert.ok(l?.add.includes('status/waiting-external'), next)
    assert.ok(!l?.add.includes('status/needs-input'), next)
  }
})

test('a duplicate or a fix found: no labels, no retire; the loop reads it', () => {
  const b = triageBox(12)
  const acts = runOn(
    [issue({ number: 12, verdict: verdict('type/bug · priority/low', 'duplicate of #3') })],
    [b],
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('an old verdict never undoes a status set since (a reply took waiting-external off)', () => {
  const acts = runOn([
    issue({
      number: 13,
      labels: ['type/bug'],
      labelEvents: [{ label: 'status/waiting-external', at: '2026-11-29T11:00:00Z' }],
      verdict: verdict('type/bug · priority/low', 'needs the version from the reporter'),
    }),
  ])
  assert.deepEqual(acts, [])
})

test('a re-triage edit is newer than the status: applied again', () => {
  const acts = runOn([
    issue({
      number: 14,
      labels: ['status/ready', 'type/bug', 'priority/low'],
      labelEvents: [{ label: 'status/ready', at: '2026-11-29T11:00:00Z' }],
      verdict: verdict('type/bug · priority/high', 'ready to deliver', {
        editedAt: '2026-11-29T12:00:00Z',
      }),
    }),
  ])
  const [l] = only(acts, 'label')
  assert.deepEqual([l?.add, l?.remove], [['priority/high'], ['priority/low']])
})

test('a status label with no event read counts as newer: left alone', () => {
  assert.deepEqual(
    runOn([
      issue({
        number: 15,
        labels: ['status/in-progress'],
        verdict: verdict('type/bug · priority/low', 'ready to deliver'),
      }),
    ]),
    [],
  )
})

test('applied already: no label; the box still goes', () => {
  const b = triageBox(16)
  const acts = runOn(
    [
      issue({
        number: 16,
        labels: ['type/bug', 'priority/low', 'status/ready'],
        labelEvents: [{ label: 'status/ready', at: '2026-11-29T10:05:00Z' }],
        verdict: verdict('type/bug · priority/low', 'ready to deliver'),
      }),
    ],
    [b],
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['retireBox'],
  )
})

test("a re-triage box launched after the verdict isn't retired: its own isn't posted yet", () => {
  const b = triageBox(17, { createdAt: '2026-11-29T11:00:00Z' })
  const acts = runOn(
    [issue({ number: 17, verdict: verdict('type/bug · priority/low', 'ready to deliver') })],
    [b],
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['label'],
  )
})

test('a triage box mid-turn is left until it rests', () => {
  const b = triageBox(18, { state: 'running', agent: 'working' })
  const acts = runOn(
    [issue({ number: 18, verdict: verdict('type/bug · priority/low', 'ready to deliver') })],
    [b],
  )
  assert.ok(!acts.some((a) => a.kind === 'retireBox'))
})

test("labels the repository doesn't have are left off and said", () => {
  const acts = runOn([
    issue({
      number: 19,
      verdict: verdict('type/bug · area/nowhere · priority/low', 'ready to deliver'),
    }),
  ])
  assert.ok(!only(acts, 'label')[0]?.add.includes('area/nowhere'))
  assert.match(only(acts, 'flag')[0]?.what ?? '', /area\/nowhere/)
})

test('priority/critical: a heads-up for the owner, not a gate', () => {
  const acts = runOn([
    issue({
      number: 20,
      title: 'tokens in logs',
      verdict: verdict('type/bug · priority/critical', 'ready to deliver'),
    }),
  ])
  assert.ok(only(acts, 'label')[0]?.add.includes('status/triaged'))
  assert.match(only(acts, 'tellOwner')[0]?.what ?? '', /critical.*tokens in logs/)
})

test('a repository not migrated: nothing', () => {
  const w = world({
    repo: {
      labels: ['area/server'],
      issues: [issue({ number: 5, verdict: verdict('type/bug', 'ready to deliver') })],
    },
  })
  assert.deepEqual(triageVerdict.run(w), [])
})

test('parsing: first line labels, Next lowercased, the first match wins', () => {
  const body = verdictBody(
    'type/bug · area/server · platform/macos · priority/high',
    'Needs a macOS box',
  )
  assert.deepEqual(proposedLabels(body), [
    'area/server',
    'platform/macos',
    'priority/high',
    'type/bug',
  ])
  assert.equal(nextOf(body), 'needs a macos box')
  assert.equal(parseVerdict(body)?.action, 'platform')
  assert.equal(parseVerdict('a comment'), undefined)
  assert.equal(triageAction('fixed on main by abc, after #12'), 'review')
  assert.equal(triageAction('ready to deliver after #12'), 'blocked')
})

test('verdictChange keeps one type and the highest priority', () => {
  const c = verdictChange({
    verdict: {
      labels: ['priority/low', 'priority/high', 'type/bug'],
      next: 'ready to deliver',
      action: 'deliver',
    },
    issueLabels: [],
    issueAuthor: 'x',
    ownersAndBot: [],
    repoLabels: undefined,
  })
  assert.deepEqual(c.add, ['priority/high', 'type/bug', 'status/triaged'])
})

test('a test-only verdict: status/ready and test-only, the one kind needing no sponsor (owner, 2026-12-11)', () => {
  assert.equal(
    triageAction('ready to deliver, test only: the fake never closes stdin'),
    'test-only',
  )
  const c = verdictChange({
    verdict: { labels: ['type/flake'], next: 'ready to deliver, test only', action: 'test-only' },
    issueLabels: [],
    issueAuthor: 'x',
    ownersAndBot: [],
    repoLabels: undefined,
  })
  assert.deepEqual(c.add, ['type/flake', 'priority/high', 'status/ready', 'test-only'])
})

test('needs something from the reporter: waiting-external, unless the reporter is the owner, a co-owner or the bot (needs-input)', () => {
  const ask = (issueAuthor: string) =>
    verdictChange({
      verdict: {
        labels: ['type/bug'],
        next: 'needs the logs from the reporter',
        action: 'reporter',
      },
      issueLabels: [],
      issueAuthor,
      ownersAndBot: ['the-owner', 'a-co-owner', 'the-bot'],
      repoLabels: undefined,
    }).status
  assert.equal(ask('someone'), 'status/waiting-external')
  assert.equal(ask('the-owner'), 'status/needs-input')
  assert.equal(ask('a-co-owner'), 'status/needs-input')
  assert.equal(ask('the-bot'), 'status/needs-input')
})

test('a flake ready to deliver goes straight to ready, no sponsor (owner, 2026-12-16)', () => {
  const c = verdictChange({
    verdict: { labels: ['type/flake'], next: 'ready to deliver', action: 'deliver' },
    issueLabels: [],
    issueAuthor: 'x',
    ownersAndBot: [],
    repoLabels: undefined,
  })
  assert.deepEqual(c.add, ['type/flake', 'priority/high', 'status/ready'])
})

test('a bug the bot observed and filed goes straight to ready; one Norm filed from a report does not (owner, 2026-12-21)', () => {
  const change = (observedByBot: boolean) =>
    verdictChange({
      verdict: {
        labels: ['type/bug', 'priority/low'],
        next: 'ready to deliver',
        action: 'deliver',
      },
      issueLabels: [],
      issueAuthor: BOT,
      ownersAndBot: [],
      repoLabels: undefined,
      observedByBot,
    }).add
  assert.deepEqual(change(true), ['type/bug', 'priority/low', 'status/ready'])
  assert.deepEqual(change(false), ['type/bug', 'priority/low', 'status/triaged'])
  // The rule passes it: the bot opened it, and it isn't Norm's from a report.
  const labelsOn = (over: Parameters<typeof issue>[0]) =>
    only(
      runOn([
        issue({
          number: 7,
          verdict: verdict('type/bug · priority/low', 'ready to deliver'),
          ...over,
        }),
      ]),
      'label',
    )[0]?.add
  assert.ok(labelsOn({ author: BOT })?.includes('status/ready'))
  assert.ok(labelsOn({ author: BOT, fromReport: true })?.includes('status/triaged'))
  assert.ok(labelsOn({})?.includes('status/triaged'))
})
