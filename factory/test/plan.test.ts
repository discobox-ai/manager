import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from '../src/config.ts'
import { GATES } from '../src/gates.ts'
import type { Action, BoxRef } from '../src/plan.ts'
import { dedupe, describe, executeAll } from '../src/plan.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { FakeDiscobox, FakeGitHub } from './helpers.ts'

const ref = (id: string): BoxRef => ({
  id,
  job: 'deliver',
  repo: 'example-org/app',
  issue: '5',
  pr: '9',
})
const wake = (id: string, line: string, once?: string): Action => ({
  kind: 'wakeBox',
  rule: 'r',
  box: ref(id),
  line,
  once,
  why: 'w',
  gate: GATES.sleepingEvent,
})

test("execute: a wake the box didn't take keeps its once-key, so the next heartbeat retries", async () => {
  const dbx = new FakeDiscobox()
  dbx.takes = 'drop'
  const wakes = new MemoryWakeLog()
  const deps = { gh: new FakeGitHub(), dbx, wakes, gapMs: 0, wakeTiming: { pollMs: 1, tries: 2 } }
  const failures = await executeAll([wake('sbx_d', 'rebase', 'k1')], deps)
  assert.match(failures[0]?.error ?? '', /didn't take it; will retry/)
  assert.ok(!wakes.has('k1'))
  dbx.takes = 'take'
  assert.deepEqual(await executeAll([wake('sbx_d', 'rebase', 'k1')], deps), [])
  assert.ok(wakes.has('k1'))
})

test('one line per action: what, why and the gates row', () => {
  const a: Action = {
    kind: 'label',
    rule: 'pr-in-review',
    target: { type: 'pr', repo: 'example-org/app', number: 3, state: 'OPEN' },
    add: ['status/in-review'],
    remove: [],
    why: 'green',
    gate: GATES.implPrGreen,
  }
  assert.equal(
    describe(a),
    'pr-in-review: label PR app#3 +status/in-review  (green; gates: An implementation PR is green, with no conflict)',
  )
  assert.match(
    describe(wake('sbx_a', 'go')),
    /^r: wake discobox:\/\/\/sbx_a \(deliver app#5\): "go"/,
  )
})

test('one wake per box, the first; none for a box being retired; the same act once', () => {
  const retire: Action = {
    kind: 'retireBox',
    rule: 'f',
    box: ref('sbx_b'),
    why: '',
    gate: GATES.finished,
  }
  const close: Action = {
    kind: 'closeIssue',
    rule: 'f',
    repo: 'example-org/app',
    number: 5,
    reason: 'completed',
    comment: 'Delivered in #9.',
    why: 'x',
    gate: GATES.prMerges,
  }
  const out = dedupe([
    wake('sbx_a', 'first'),
    wake('sbx_a', 'second'),
    wake('sbx_b', 'x'),
    retire,
    close,
    { ...close, why: 'y' },
  ])
  assert.deepEqual(
    out.map((a) => (a.kind === 'wakeBox' ? a.line : a.kind)),
    ['first', 'retireBox', 'closeIssue'],
  )
})

test('execute: a failure is recorded and the rest carry on', async () => {
  const gh = new FakeGitHub(new Map(), ['addLabels'])
  const dbx = new FakeDiscobox()
  const wakes = new MemoryWakeLog()
  const acts: Action[] = [
    {
      kind: 'label',
      rule: 'r',
      target: { type: 'issue', repo: 'example-org/app', number: 1 },
      add: ['status/needs-input'],
      remove: ['status/in-progress'],
      why: '',
      gate: GATES.question,
    },
    {
      kind: 'closeIssue',
      rule: 'r',
      repo: 'example-org/app',
      number: 2,
      reason: 'completed',
      comment: 'Delivered in #9.',
      why: '',
      gate: GATES.prMerges,
    },
    { kind: 'retireBox', rule: 'r', box: ref('sbx_c'), why: '', gate: GATES.finished },
    wake('sbx_d', 'carry on', 'k1'),
    { kind: 'flag', rule: 'r', subject: 's', what: 'w', why: '', gate: GATES.finished },
  ]
  const failures = await executeAll(acts, {
    gh,
    dbx,
    wakes,
    gapMs: 0,
    wakeTiming: { pollMs: 1, tries: 2 },
  })
  assert.equal(failures.length, 1)
  assert.match(failures[0]?.error ?? '', /403/)
  assert.deepEqual(gh.calls, [
    ['addLabels', 'example-org/app', 1, ['status/needs-input']],
    // Comment first, then close (github skill, Closing).
    ['comment', 'example-org/app', 2, 'Delivered in #9.'],
    ['closeIssue', 'example-org/app', 2, 'completed'],
  ])
  assert.deepEqual(dbx.calls, [
    ['rm', 'sbx_c'],
    ['start', 'sbx_d'],
    ['send', 'sbx_d', 'carry on'],
    ['sendKey', 'sbx_d', 'Enter'],
  ])
  assert.ok(wakes.has('k1'), 'a one-shot wake is recorded once it is sent')
})

test('quick actions run before those that wait on a box, whatever the rules order', async () => {
  const gh = new FakeGitHub()
  const dbx = new FakeDiscobox()
  const order: string[] = []
  const realLabels = gh.addLabels.bind(gh)
  gh.addLabels = async (...a: Parameters<typeof gh.addLabels>) => {
    order.push('label')
    return realLabels(...a)
  }
  const realStart = dbx.start.bind(dbx)
  dbx.start = async (id: string) => {
    order.push('wake')
    return realStart(id)
  }
  const acts: Action[] = [
    wake('sbx_d', 'carry on', 'k2'),
    {
      kind: 'label',
      rule: 'r',
      target: { type: 'issue', repo: 'example-org/app', number: 1 },
      add: ['status/ready'],
      remove: [],
      why: '',
      gate: GATES.triageVerdict,
    },
  ]
  await executeAll(acts, {
    gh,
    dbx,
    wakes: new MemoryWakeLog(),
    gapMs: 0,
    wakeTiming: { pollMs: 1, tries: 2 },
  })
  assert.deepEqual(order, ['label', 'wake'])
})

test('the heartbeat never executes a launch: it fails loudly, pointing at factory launch', async () => {
  const failures = await executeAll(
    [
      {
        kind: 'launch',
        rule: 'r',
        job: 'deliver',
        repo: 'example-org/app',
        issue: 1,
        why: '',
        gate: GATES.readySlot,
      },
    ],
    { gh: new FakeGitHub(), dbx: new FakeDiscobox(), wakes: new MemoryWakeLog() },
  )
  assert.match(failures[0]?.error ?? '', /factory launch/)
})

test('refreshSkills copies worker-skills/ into both skill folders, then types its line', async () => {
  const dbx = new FakeDiscobox()
  const acts: Action[] = [
    {
      kind: 'refreshSkills',
      rule: 'skills',
      box: { ...ref('sbx_g'), job: 'merge-gate' },
      behind: 2,
      line: 're-read',
      why: '',
      gate: GATES.skills,
    },
    {
      kind: 'refreshSkills',
      rule: 'skills',
      box: { ...ref('sbx_n'), job: 'norm' },
      behind: 1,
      why: '',
      gate: GATES.skills,
    },
  ]
  const deps = {
    gh: new FakeGitHub(),
    dbx,
    wakes: new MemoryWakeLog(),
    gapMs: 0,
    wakeTiming: { pollMs: 1, tries: 2 },
  }
  const dir = join(repoRoot, 'worker-skills')
  assert.deepEqual(await executeAll(acts, { ...deps, skillsDir: dir }), [])
  assert.deepEqual(
    dbx.calls.map((c) => (c[0] === 'cp' ? `cp ${String(c[2])}` : `${c[0]} ${String(c[1])}`)),
    [
      'cp sbx_g:.claude/skills/',
      'cp sbx_g:.agents/skills/',
      'start sbx_g',
      'send sbx_g',
      'sendKey sbx_g',
      // Norm: copied, nothing typed.
      'cp sbx_n:.claude/skills/',
      'cp sbx_n:.agents/skills/',
    ],
  )
  // Without a worker-skills/ that is origin/main's, nothing is copied: a failure.
  const f = await executeAll(acts.slice(0, 1), { ...deps, dbx: new FakeDiscobox() })
  assert.match(f[0]?.error ?? '', /push first/)
})

test('a long-lived start copies the skills in after the prompt, before the re-arm line', async () => {
  const a: Action = {
    kind: 'wakeBox',
    rule: 'longlived',
    box: { ...ref('sbx_g'), job: 'merge-gate' },
    line: 'rearm',
    longLived: true,
    refreshSkills: true,
    why: '',
    gate: GATES.longLived,
  }
  const run = async (skillsDir?: string) => {
    const dbx = new FakeDiscobox()
    const deps = { gh: new FakeGitHub(), dbx, wakes: new MemoryWakeLog(), gapMs: 0 }
    await executeAll([a], { ...deps, wakeTiming: { pollMs: 1, tries: 2 }, skillsDir })
    return dbx.calls.map((c) => c[0])
  }
  assert.deepEqual(await run(join(repoRoot, 'worker-skills')), [
    'start',
    'cp',
    'cp',
    'send',
    'sendKey',
  ])
  // Not origin/main's: it still re-arms, with the skills it has.
  assert.deepEqual(await run(), ['start', 'send', 'sendKey'])
})
