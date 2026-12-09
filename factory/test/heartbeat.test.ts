// The whole heartbeat over the recorded-shape fixtures: one discobox ls and
// one GraphQL answer per repository in, one line per action out.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heartbeat, selectRules } from '../src/commands/heartbeat.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { parseVerdicts } from '../src/github.ts'
import {
  APP,
  FakeDiscobox,
  FakeGitHub,
  NOW,
  config,
  fixtureBoxes,
  fixtureRepo,
  readFixture,
} from './helpers.ts'

/** The app's read, with the verdict the second query brings for #42. */
function app() {
  const r = fixtureRepo(APP, 'graphql-app.json')
  const v = parseVerdicts(JSON.parse(readFixture('graphql-verdicts.json')).data).get(42)
  const i = r.issues.find((x) => x.number === 42)
  if (i && v) i.verdict = v
  return r
}

const repos = () =>
  new Map([
    [APP, app()],
    ['example-org/tools', fixtureRepo('example-org/tools', 'graphql-tools.json')],
  ])

async function dry(only?: string[]) {
  const lines: string[] = []
  const out = await heartbeat({
    config: config(),
    gh: new FakeGitHub(repos()),
    dbx: new FakeDiscobox(fixtureBoxes()),
    wakes: new MemoryWakeLog(),
    apply: false,
    only,
    now: NOW,
    print: (l) => lines.push(l),
  })
  return { out, lines }
}

test('the fixture world: each rule finds its case', async () => {
  const { out, lines } = await dry()
  assert.deepEqual(out.errors, [])
  const summary = out.actions.map((a) => `${a.rule} ${a.kind}`)
  assert.deepEqual(summary, [
    'finished closeIssue', // app#11: PR 21 merged without closing it
    'finished retireBox',
    'triage-verdict label', // app#42: its verdict, not yet applied
    'stuck-drafts wakeBox', // PR 20: a draft, checks done, box stopped
    'longlived wakeBox', // the pr-check box is down
    'pr-in-review label', // PR 30: green, the bot's Process check
    'pr-in-review label', // PR 31: an ADR PR, conflict allowed
    'ready-launch launch', // app#43: untriaged, no box: its triage
    'pr-milestone setMilestone', // PR 20: its issue moved to v1.1
    'waiting-external closeIssue', // app#40: 50 days with no reply
    'stale-in-progress flag', // app#13: in progress, no box
    'stale-in-progress flag', // app#43: untriaged again, no box
    'stale-in-progress flag', // app#43: the reporter's comment is unanswered
    'blocked-stale flag', // a fixture issue blocked for days with nothing since
    'owner-attention assign', // late: PR 30: in review this run
    'owner-attention assign', // PR 31: in review this run
    'owner-attention assign', // app#14: waits on the owner
  ])
  assert.equal(lines.length, out.actions.length)
  assert.match(lines[0] ?? '', /close app#11 as completed, commenting "Delivered in #21\."/)
})

test('a dry run changes nothing', async () => {
  const gh = new FakeGitHub(repos())
  const dbx = new FakeDiscobox(fixtureBoxes())
  await heartbeat({
    config: config(),
    gh,
    dbx,
    wakes: new MemoryWakeLog(),
    apply: false,
    now: NOW,
    print: () => {},
  })
  assert.deepEqual(gh.calls, [])
  assert.deepEqual(dbx.calls, [])
})

test('--apply acts, in order', async () => {
  const gh = new FakeGitHub(repos())
  const dbx = new FakeDiscobox(fixtureBoxes())
  const queued: string[] = []
  const out = await heartbeat({
    config: config(),
    gh,
    dbx,
    wakes: new MemoryWakeLog(),
    enqueueLaunch: (argv) => queued.push(argv.join(' ')),
    apply: true,
    now: NOW,
    print: () => {},
    timing: { gapMs: 0, wakeTiming: { pollMs: 1, tries: 2 } },
  })
  assert.deepEqual(out.failures, [])
  assert.deepEqual(
    gh.calls.map((c) => `${c[0]} ${String(c[2])}`),
    [
      'comment 11',
      'closeIssue 11',
      'addLabels 42',
      'addLabels 30',
      'addLabels 31',
      'setMilestone 20',
      'comment 40',
      'closeIssue 40',
      'addAssignee 30',
      'addAssignee 31',
      'addAssignee 14',
    ],
  )
  assert.deepEqual(
    dbx.calls.map((c) => `${c[0]} ${String(c[1])}`),
    [
      'rm sbx_testmerged001',
      'start sbx_testdraft0001',
      'send sbx_testdraft0001',
      'sendKey sbx_testdraft0001',
      'start sbx_testprcheck01',
      'send sbx_testprcheck01',
      'sendKey sbx_testprcheck01',
    ],
  )
  assert.deepEqual(queued, ['next --repo example-org/app --issue 43'])
})

test('--only runs the rules named', async () => {
  const { out } = await dry(['pr-in-review'])
  assert.deepEqual(new Set(out.actions.map((a) => a.rule)), new Set(['pr-in-review']))
  assert.throws(() => selectRules(['nope']), /unknown rule nope: one of finished/)
})

test('a repository that cannot be read is reported, and the others still run', async () => {
  const only = new Map([[APP, fixtureRepo(APP, 'graphql-app.json')]])
  const out = await heartbeat({
    config: config(),
    gh: new FakeGitHub(only),
    dbx: new FakeDiscobox(fixtureBoxes()),
    wakes: new MemoryWakeLog(),
    apply: false,
    now: NOW,
    print: () => {},
  })
  assert.deepEqual(out.errors, ['example-org/tools: not read: example-org/tools: 502'])
  assert.ok(out.actions.length > 0)
})

test('nothing to do prints nothing', async () => {
  const lines: string[] = []
  await heartbeat({
    config: config(),
    gh: new FakeGitHub(
      new Map([
        [APP, fixtureRepo('example-org/tools', 'graphql-tools.json')],
        ['example-org/tools', fixtureRepo('example-org/tools', 'graphql-tools.json')],
      ]),
    ),
    dbx: new FakeDiscobox([]),
    wakes: new MemoryWakeLog(),
    apply: false,
    now: NOW,
    print: (l) => lines.push(l),
  })
  assert.deepEqual(lines, [])
})

test('the skills are read only when the skills rule runs, and copied only when not blocked', async () => {
  let reads = 0
  const read = () => {
    reads++
    return Promise.resolve({ local: new Map(), boxes: new Map(), unread: new Map() })
  }
  const run = (only?: string[]) =>
    heartbeat({
      config: config(),
      gh: new FakeGitHub(repos()),
      dbx: new FakeDiscobox(fixtureBoxes()),
      wakes: new MemoryWakeLog(),
      apply: false,
      only,
      now: NOW,
      print: () => {},
      skills: { read, dir: '/nowhere' },
    })
  await run(['pr-in-review'])
  assert.equal(reads, 0)
  await run(['skills'])
  await run()
  assert.equal(reads, 2)
})
