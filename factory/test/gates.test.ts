// The owner's gates, enforced: what no rule may ever emit, whatever the
// world looks like, and the guard that refuses it if one did.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Config } from '../src/config.ts'
import { repoRoot } from '../src/config.ts'
import { GATES } from '../src/gates.ts'
import type { Action, Kind } from '../src/plan.ts'
import { enforceGates } from '../src/plan.ts'
import { RULES } from '../src/rules/index.ts'
import { launchArgs, planLaunch } from '../src/launch.ts'
import type { World } from '../src/world.ts'
import { LABELS } from '../src/labels.ts'
import { APP, box, config, facts, issue, pr, processCheck, world } from './helpers.ts'

test('every gates.md row an action cites is still a row of the table', () => {
  const md = readFileSync(join(repoRoot, 'docs', 'gates.md'), 'utf8')
  const rows = md.split('\n').filter((l) => l.startsWith('| '))
  for (const g of Object.values(GATES)) {
    if (g.startsWith('docs/') || g.startsWith('workers,') || g.startsWith('github,')) continue
    assert.ok(
      rows.some((r) => r.startsWith(`| ${g} |`)),
      `docs/gates.md has no row "${g}"`,
    )
  }
})

test('every rule names the gates rows it carries out', () => {
  for (const r of RULES) assert.ok(r.gates.length > 0, r.name)
})

/** A world with something for every rule to do. */
function busyWorld(c: Config): World {
  const green = pr({ number: 1 })
  green.comments = [processCheck(green)]
  return world({
    config: c,
    skills: {
      local: new Map([['merge-gate/SKILL.md', 'new']]),
      boxes: new Map([['sbx_testgate0000', new Map([['merge-gate/SKILL.md', 'old']])]]),
      unread: new Map(),
    },
    boxes: [
      box({ issue: '10', pr: '20', job: 'deliver' }),
      box({ issue: '11', pr: '21', job: 'deliver' }),
      box({ issue: '12', pr: '22', job: 'deliver' }),
      box({ pr: '22', job: 'rebase' }), // PR 22 conflicts: its rebase worker is woken
      box({ issue: '13', pr: '23', job: 'deliver' }),
      box({ issue: '14', job: 'deliver', 'needs-input': '' }),
      box({ job: 'pr-check' }),
      box({ job: 'merge-gate' }, { id: 'sbx_testgate0000', state: 'running' }),
      box({ job: 'norm' }),
      box({ issue: '15', pr: '25', job: 'adhoc' }),
      box({ issue: '32', job: 'triage', ready: '' }, { createdAt: '2026-11-29T09:00:00Z' }),
    ],
    repo: {
      prs: [
        green,
        pr({ number: 20, isDraft: true }),
        pr({ number: 21, ci: 'FAILURE' }),
        pr({ number: 22, mergeable: 'CONFLICTING' }),
        pr({
          number: 23,
          closes: [
            {
              number: 13,
              state: 'OPEN',
              labels: ['type/bug'],
              milestone: { number: 2, title: 'v1.0' },
            },
          ],
        }),
        pr({ number: 25, isDraft: true }),
      ],
      issues: [
        issue({ number: 14, labels: ['status/in-progress'] }),
        issue({ number: 30, labels: ['status/ready'] }),
        issue({ number: 31 }),
        issue({
          number: 32,
          verdict: {
            author: 'the-bot',
            at: '2026-11-29T10:00:00Z',
            editedAt: '',
            body: '**Triage:** type/bug · priority/critical\n\n**Next:** needs a decision between X and Y',
          },
        }),
      ],
      labels: LABELS.map((l) => l.name),
    },
  })
}

const all = (w: World): Action[] => RULES.flatMap((r) => r.run(w))

const STARTS: Kind[] = ['wakeBox', 'startBox', 'launch', 'refreshSkills']

test('the action set has no merge, no push and no credential approval', () => {
  const kinds: Kind[] = [
    'label',
    'comment',
    'closeIssue',
    'retireBox',
    'wakeBox',
    'startBox',
    'launch',
    'flag',
    'tellOwner',
    'sendSnapshot',
    'refreshSkills',
    'setMilestone',
    'assign',
  ]
  for (const a of all(busyWorld(config()))) assert.ok(kinds.includes(a.kind), a.kind)
  // Compile-time: a 'merge' kind is not an Action.
  // @ts-expect-error -- there is no merge action
  const merge: Kind = 'merge'
  assert.ok(merge)
})

test('the busy world exercises the wake rules (so the gates tests below mean something)', () => {
  const acts = all(busyWorld(config()))
  const rules = new Set(acts.filter((a) => a.kind === 'wakeBox').map((a) => a.rule))
  for (const r of ['stuck-drafts', 'ci-failed', 'conflict', 'longlived']) {
    assert.ok(rules.has(r), `${r} woke nothing`)
  }
  // The triage verdict's: labels, the owner told (a decision, a critical), its box retired.
  assert.ok(
    acts.some((a) => a.kind === 'refreshSkills'),
    'skills refreshed nothing',
  )
  assert.ok(
    acts.some((a) => a.kind === 'setMilestone'),
    'pr-milestone set nothing',
  )
  const tv = acts.filter((a) => a.rule === 'triage-verdict').map((a) => a.kind)
  assert.deepEqual(tv, ['label', 'tellOwner', 'tellOwner'])
})

test('while workers.stopped, no rule starts, wakes or launches anything', () => {
  const c = config((x) => {
    x.workers.stopped = true
  })
  const starts = all(busyWorld(c)).filter((a) => STARTS.includes(a.kind))
  assert.deepEqual(starts, [])
})

test('while workers.paused, no rule wakes a worker outside pausedExcept', () => {
  const c = config((x) => {
    x.workers.paused = true
    x.workers.pausedExcept = [11]
  })
  for (const a of all(busyWorld(c))) {
    if (a.kind === 'wakeBox' && !a.longLived)
      assert.equal(a.box.issue, '11', `${a.rule} woke ${a.box.issue}`)
    assert.notEqual(a.kind, 'launch')
  }
})

test("no rule wakes or retires the owner's own boxes, or retires a long-lived one", () => {
  for (const a of all(busyWorld(config()))) {
    if (a.kind === 'wakeBox' || a.kind === 'retireBox')
      assert.ok(!['adhoc', 'prototype'].includes(a.box.job))
    if (a.kind === 'retireBox') assert.ok(!['pr-check', 'norm', 'merge-gate'].includes(a.box.job))
  }
})

test('every PR label targets an open PR', () => {
  for (const a of all(busyWorld(config()))) {
    if (a.kind === 'label' && a.target.type === 'pr') assert.equal(a.target.state, 'OPEN')
  }
})

// ------------------------------------------------------------- the guard

const launch = (issue: number, job = 'deliver'): Action => ({
  kind: 'launch',
  rule: 't',
  job,
  repo: 'example-org/app',
  issue,
  why: '',
  gate: GATES.readySlot,
})

const ctx = (c: Config, running = 0, triage = 0) => ({
  config: c,
  runningWorkers: running,
  runningTriage: triage,
})

test('the guard refuses any start while stopped', () => {
  const c = config((x) => {
    x.workers.stopped = true
  })
  const wake: Action = {
    kind: 'wakeBox',
    rule: 't',
    box: { id: 'sbx_x', job: 'pr-check', repo: '', issue: '', pr: '' },
    line: 'x',
    longLived: true,
    why: '',
    gate: GATES.longLived,
  }
  const { kept, refused } = enforceGates([launch(1), wake], ctx(c))
  assert.deepEqual(kept, [])
  assert.equal(refused.length, 2)
})

test('the guard refuses a launch outside pausedExcept while paused', () => {
  const c = config((x) => {
    x.workers.paused = true
    x.workers.pausedExcept = [7]
  })
  const { kept, refused } = enforceGates([launch(7), launch(8)], ctx(c))
  assert.deepEqual(
    kept.map((a) => (a.kind === 'launch' ? a.issue : 0)),
    [7],
  )
  assert.match(refused[0]?.reason ?? '', /paused/)
})

test('the guard refuses launches past workers.max and workers.triageMax, counting its own', () => {
  const c = config() // max 10, triageMax 3
  const r1 = enforceGates([launch(1), launch(2)], ctx(c, 9))
  assert.equal(r1.kept.length, 1)
  assert.match(r1.refused[0]?.reason ?? '', /workers\.max/)
  const r2 = enforceGates(
    [launch(1, 'triage'), launch(2, 'triage'), launch(3, 'deliver')],
    ctx(c, 0, 2),
  )
  assert.deepEqual(
    r2.kept.map((a) => (a.kind === 'launch' ? a.issue : 0)),
    [1, 3],
  )
})

test('the guard refuses a label on a PR not known to be open', () => {
  const a = {
    kind: 'label',
    rule: 't',
    target: { type: 'pr', repo: 'example-org/app', number: 1, state: 'MERGED' },
    add: ['status/in-review'],
    remove: [],
    why: '',
    gate: GATES.implPrGreen,
  } as unknown as Action
  assert.equal(enforceGates([a], ctx(config())).refused.length, 1)
})

test("the guard refuses waking or retiring the owner's box, and retiring a long-lived one", () => {
  const ref = (job: string) => ({ id: 'sbx_x', job, repo: '', issue: '', pr: '' })
  const acts: Action[] = [
    { kind: 'wakeBox', rule: 't', box: ref('adhoc'), line: 'x', why: '', gate: GATES.conflict },
    { kind: 'retireBox', rule: 't', box: ref('prototype'), why: '', gate: GATES.finished },
    { kind: 'retireBox', rule: 't', box: ref('merge-gate'), why: '', gate: GATES.finished },
  ]
  assert.equal(enforceGates(acts, ctx(config())).refused.length, 3)
})

test('factory launch: no skill launches while stopped, paused outside pausedExcept, or past max', () => {
  const skills = [
    'deliver-issue',
    'triage-issue',
    'propose-adr',
    'fix-ci',
    'rebase-pr',
    'prototype',
  ]
  const full = Array.from({ length: 10 }, (_, i) =>
    box({ job: i % 2 ? 'adhoc' : 'triage', issue: String(900 + i) }, { state: 'running' }),
  )
  const cases: [string, Config, ReturnType<typeof box>[]][] = [
    ['stopped', config((c) => (c.workers.stopped = true)), []],
    ['paused', config((c) => (c.workers.paused = true)), []],
    ['max', config(), full],
  ]
  for (const skill of skills) {
    for (const [want, c, boxes] of cases) {
      const a = launchArgs({ skill, repo: APP, issue: 5, prompt: 'Do #5.' })
      const got = planLaunch(a, facts({ boxes }, c)).refusals.map((r) => r.reason)
      assert.ok(got.includes(want as never), `${skill}: ${want} not refused (${got.join(',')})`)
    }
  }
  const triage = launchArgs({ skill: 'triage-issue', repo: APP, issue: 5 })
  const three = full.filter((b) => b.tags.job === 'triage').slice(0, 3)
  assert.deepEqual(
    planLaunch(triage, facts({ boxes: three })).refusals.map((r) => r.reason),
    ['triageMax'],
  )
})

test('the guard types nothing into Norm but a snapshot, and a snapshot only into Norm', () => {
  const ref = (job: string) => ({ id: 'sbx_x', job, repo: '', issue: '', pr: '' })
  const snap = (job: string): Action => ({
    kind: 'sendSnapshot',
    rule: 't',
    box: ref(job),
    local: '/s/norm.md',
    stamp: '20261130T1737Z',
    word: 'New snapshot',
    why: '',
    gate: GATES.longLived,
  })
  const acts: Action[] = [
    {
      kind: 'wakeBox',
      rule: 't',
      box: ref('norm'),
      line: 'stop posting',
      why: '',
      gate: GATES.longLived,
    },
    snap('merge-gate'),
    snap('norm'),
  ]
  const { kept, refused } = enforceGates(acts, ctx(config()))
  assert.deepEqual(
    kept.map((a) => a.kind),
    ['sendSnapshot'],
  )
  assert.equal(refused.length, 2)
  const stopped = config((x) => (x.workers.stopped = true))
  assert.equal(enforceGates([snap('norm')], ctx(stopped)).kept.length, 0)
})

test('while paused, a running worker may still be typed into; a sleeping one is not started', () => {
  const c = config((x) => {
    x.workers.paused = true
    x.workers.pausedExcept = []
  })
  const wake = (running: boolean): Action => ({
    kind: 'wakeBox',
    rule: 't',
    box: { id: 'sbx_x', job: 'deliver', repo: APP, issue: '5', pr: '' },
    line: 'carry on',
    running,
    why: '',
    gate: GATES.sleepingEvent,
  })
  const { kept, refused } = enforceGates([wake(true), wake(false)], ctx(c))
  assert.equal(kept.length, 1)
  assert.equal(refused.length, 1)
})

const refresh = (job: string, line?: string): Action => ({
  kind: 'refreshSkills',
  rule: 't',
  box: { id: 'sbx_x', job, repo: '', issue: '', pr: '' },
  behind: 1,
  ...(line === undefined ? {} : { line }),
  why: '',
  gate: GATES.skills,
})

test('the guard refreshes only long-lived boxes, and types nothing into Norm', () => {
  const { kept, refused } = enforceGates(
    [
      refresh('merge-gate', 're-read'),
      refresh('norm'),
      refresh('deliver', 'x'),
      refresh('norm', 'x'),
    ],
    ctx(config()),
  )
  assert.deepEqual(
    kept.map((a) => (a.kind === 'refreshSkills' ? a.box.job : '')),
    ['merge-gate', 'norm'],
  )
  assert.match(refused[0]?.reason ?? '', /only long-lived/)
  assert.match(refused[1]?.reason ?? '', /only snapshots/)
})

test('the guard refuses a refresh while stopped, and a milestone on a PR not open', () => {
  const c = config((x) => {
    x.workers.stopped = true
  })
  assert.equal(enforceGates([refresh('merge-gate', 'x')], ctx(c)).kept.length, 0)
  const ms = {
    kind: 'setMilestone',
    rule: 't',
    target: { type: 'pr', repo: 'example-org/app', number: 1, state: 'MERGED' },
    milestone: { number: 1, title: 'v1' },
    why: '',
    gate: GATES.prMilestone,
  } as unknown as Action
  assert.match(enforceGates([ms], ctx(config())).refused[0]?.reason ?? '', /merged or closed/)
})

test('a protected box is never retired by a rule, and says nothing each heartbeat (2027-01-01)', () => {
  const retire = (prot: boolean): Action =>
    ({
      kind: 'retireBox',
      rule: 'finished',
      box: {
        id: 'sbx_keep',
        job: 'triage',
        repo: APP,
        issue: '7',
        pr: '',
        ...(prot ? { protected: true } : {}),
      },
      why: 'its issue closed',
      gate: GATES.finished,
    }) as Action
  const kept = enforceGates([retire(true)], ctx(config()))
  assert.deepEqual(kept.kept, [])
  assert.deepEqual(kept.refused, [])
  assert.equal(enforceGates([retire(false)], ctx(config())).kept.length, 1)
})
