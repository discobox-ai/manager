// Status in the Factory project (owner, 2026-12-16; docs/labels.md, Status
// in the Factory project): read from the labels or the project, routed to
// either per manager.yaml github.project, the project-sync migration, and the
// sponsor read from the project's Status changes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Config } from '../src/config.ts'
import { ConfigError, parseConfig } from '../src/config.ts'
import { heartbeat, plan } from '../src/commands/heartbeat.ts'
import { doneActions, syncConfig } from '../src/commands/project-sync.ts'
import { itemStatus } from '../src/commands/item-status.ts'
import {
  FetchGitHub,
  parseProject,
  parseVerdicts,
  projectFields,
  repoQuery,
} from '../src/github.ts'
import { describePlan, launchArgs, planLaunch } from '../src/launch.ts'
import type { Action } from '../src/plan.ts'
import { carryOut, describe, execute } from '../src/plan.ts'
import { RULES } from '../src/rules/index.ts'
import { syncActions } from '../src/rules/project-sync.ts'
import { sponsorOf, unsponsored } from '../src/sponsor.ts'
import { MemoryWakeLog } from '../src/state.ts'
import type { ItemStatus, ItemStatusReader, ProjectWriter } from '../src/status.ts'
import {
  ProjectStatus,
  projectRead,
  projectStatusFor,
  routeStatus,
  statusEventsIn,
  statusEventsOf,
  statusMode,
  statusNamed,
  statusWord,
  statusesOf,
  statusView,
} from '../src/status.ts'
import {
  APP,
  FakeDiscobox,
  FakeGitHub,
  NOW,
  config,
  detail,
  facts,
  fixtureBoxes,
  fixtureRepo,
  issue,
  pr,
  processCheck,
  readFixture,
  review,
  world,
} from './helpers.ts'

const project = (statusWrite: boolean, statusSource: 'labels' | 'project') => (c: Config) => {
  c.github.project = { owner: 'example-org', number: 5, statusWrite, statusSource }
}
const OFF = config(project(false, 'labels'))
const DUAL = config(project(true, 'labels'))
const CUT = config(project(true, 'project'))

/** A ProjectWriter that records its calls; items get ids from the content. */
class FakeProject implements ProjectWriter {
  readonly calls: unknown[][] = []
  projectStatusField(owner: string, number: number) {
    this.calls.push(['field', owner, number])
    return Promise.resolve({
      projectId: 'PVT_1',
      fieldId: 'F_status',
      options: {
        New: 'o-new',
        Ready: 'o-ready',
        'In review': 'o-rev',
        Done: 'o-done',
        Paused: 'o-paused',
        'Needs input': 'o-input',
      },
    })
  }
  contentId(repo: string, number: number) {
    this.calls.push(['contentId', repo, number])
    return Promise.resolve(`C_${number}`)
  }
  addProjectItem(projectId: string, contentId: string) {
    this.calls.push(['add', projectId, contentId])
    return Promise.resolve(`I_${contentId}`)
  }
  setProjectItemStatus(projectId: string, itemId: string, fieldId: string, optionId: string) {
    this.calls.push(['set', projectId, itemId, fieldId, optionId])
    return Promise.resolve()
  }
}

// ------------------------------------------------------------------ config

test('manager.yaml: github.project parses; a bad statusSource fails', () => {
  // The real file's switches change with the rollout (2026-12-16: dual
  // write on), so only its project and the switches' types are checked.
  const real = parseConfig(readFixture('../../../manager.yaml'))
  assert.equal(real.github.project?.owner, 'discobox-ai')
  assert.equal(real.github.project?.number, 5)
  assert.equal(typeof real.github.project?.statusWrite, 'boolean')
  assert.ok(['labels', 'project'].includes(real.github.project?.statusSource ?? ''))
  assert.equal(statusMode(config()), 'labels')
  assert.equal(statusMode(DUAL), 'dual')
  assert.equal(statusMode(CUT), 'project')
  assert.deepEqual(projectRead(CUT), { owner: 'example-org', number: 5, events: true })
  const bad = readFixture('manager.yaml').replace(
    /^github:\n/m,
    'github:\n  project:\n    owner: o\n    number: 5\n    statusSource: board\n',
  )
  assert.throws(() => parseConfig(bad), ConfigError)
})

test('the queries are as they were with the project off; on, they ask for its items', () => {
  assert.equal(repoQuery([1]), repoQuery([1], undefined))
  assert.doesNotMatch(repoQuery([1]), /projectItems/)
  assert.match(repoQuery([1], projectRead(DUAL)), /projectItems\(first:10\)/)
  assert.doesNotMatch(repoQuery([1], projectRead(DUAL)), /PROJECT_V2_ITEM_STATUS_CHANGED_EVENT/)
  assert.match(projectFields(projectRead(CUT)), /statusEvents: timelineItems/)
})

// ------------------------------------------------------------------- reading

test('parseProject keeps the configured project only, and its Status changes', () => {
  const p = { owner: 'example-org', number: 5 }
  const node = {
    id: 'I_node',
    projectItems: {
      nodes: [
        { id: 'PVTI_other', project: { number: 5, owner: { login: 'someone-else' } } },
        {
          id: 'PVTI_mine',
          project: { number: 5, owner: { login: 'example-org' } },
          fieldValueByName: { name: 'Ready' },
        },
      ],
    },
    statusEvents: {
      nodes: [
        {
          createdAt: '2026-12-01T00:00:00Z',
          status: 'Ready',
          previousStatus: 'Triaged',
          actor: { login: 'a-dev' },
          project: { number: 5, owner: { login: 'example-org' } },
        },
        {
          createdAt: '2026-12-02T00:00:00Z',
          status: 'Ready',
          previousStatus: 'New',
          actor: { login: 'x' },
          project: { number: 9, owner: { login: 'example-org' } },
        },
      ],
    },
  }
  assert.deepEqual(parseProject(node, p), {
    nodeId: 'I_node',
    projectItemId: 'PVTI_mine',
    projectStatus: 'Ready',
    statusEvents: [
      { status: 'Ready', previous: 'Triaged', at: '2026-12-01T00:00:00Z', by: 'a-dev' },
    ],
  })
  // Not in the project: its node id only. Not read: nothing.
  assert.deepEqual(parseProject({ id: 'I_x', projectItems: { nodes: [] } }, p), { nodeId: 'I_x' })
  assert.deepEqual(parseProject({ number: 3 }, p), {})
  assert.deepEqual(parseProject(node, undefined), {})
})

test('status reads from the labels, or from the project once it is the source', () => {
  const i = issue({
    labels: ['status/triaged', 'type/bug'],
    projectItemId: 'PVTI_1',
    projectStatus: 'Ready',
  })
  assert.deepEqual(statusesOf(OFF, i), ['status/triaged'])
  assert.deepEqual(statusesOf(DUAL, i), ['status/triaged'])
  assert.deepEqual(statusesOf(CUT, i), ['status/ready'])
  assert.deepEqual(statusView(CUT, i), ['type/bug', 'status/ready'])
  // New or Done or no Status in the project: no status.
  assert.deepEqual(statusesOf(CUT, { ...i, projectStatus: 'New' }), [])
  assert.deepEqual(statusesOf(CUT, { ...i, projectStatus: '' }), [])
  // Read from the project but not on it yet: New, its labels ignored
  // (co-owner, 2026-12-19). Its project fields not read at all: its labels,
  // so a failed read never makes everything look new.
  assert.deepEqual(statusesOf(CUT, { ...i, projectItemId: undefined, nodeId: 'I_1' }), [])
  assert.deepEqual(statusesOf(CUT, { ...i, projectItemId: undefined }), ['status/triaged'])
})

test('a PR with two status labels shows the most telling one', () => {
  assert.equal(projectStatusFor(['status/in-review', 'status/paused']), 'Paused')
  assert.equal(projectStatusFor(['status/in-progress', 'status/needs-input']), 'Needs input')
  assert.equal(projectStatusFor([]), 'New')
})

// ------------------------------------------------------------------- sponsor

test('the sponsor, at cutover, is the assignee who last moved it to Ready in the project', () => {
  const i = {
    labels: [],
    assignees: ['a-dev'],
    projectItemId: 'PVTI_1',
    // The label says the bot readied it; the project, the assignee.
    labelEvents: [{ label: 'status/ready', at: '2026-12-01T00:00:00Z', by: 'the-bot' }],
    statusEvents: [
      { status: 'Triaged', previous: 'New', at: '2026-12-01T00:00:00Z', by: 'the-bot' },
      { status: 'Ready', previous: 'Triaged', at: '2026-12-02T00:00:00Z', by: 'a-dev' },
    ],
  }
  assert.equal(sponsorOf(i, 'the-bot'), undefined)
  assert.equal(sponsorOf(i, 'the-bot', 'project'), 'a-dev')
  assert.equal(unsponsored(i, 'the-bot', 'project'), undefined)
  // The bot moving it back to Ready keeps the person's sponsorship.
  const back = {
    ...i,
    statusEvents: [
      ...i.statusEvents,
      { status: 'Ready', previous: 'In progress', at: '2026-12-03T00:00:00Z', by: 'the-bot' },
    ],
  }
  assert.equal(sponsorOf(back, 'the-bot', 'project'), 'a-dev')
  // Someone not assigned: no sponsor.
  assert.match(unsponsored({ ...i, assignees: ['other'] }, 'the-bot', 'project') ?? '', /assignees/)
  assert.deepEqual(
    statusEventsOf(CUT, i).map((e) => e.label),
    ['status/triaged', 'status/ready'],
  )
})

test('ready-launch at cutover: the project says Ready, sponsored there; labels are ignored', () => {
  const ready = issue({
    number: 7,
    labels: ['status/triaged'],
    assignees: ['a-dev'],
    projectItemId: 'PVTI_7',
    projectStatus: 'Ready',
    statusEvents: [
      { status: 'Ready', previous: 'Triaged', at: '2026-12-02T00:00:00Z', by: 'a-dev' },
    ],
  })
  const stale = issue({
    number: 8,
    labels: ['status/ready'],
    assignees: ['a-dev'],
    labelEvents: [{ label: 'status/ready', at: '2026-11-20T00:00:00Z', by: 'a-dev' }],
    projectItemId: 'PVTI_8',
    projectStatus: 'Triaged',
  })
  const rule = RULES.find((r) => r.name === 'ready-launch')!
  const w = (c: Config) => world({ config: c, repo: { issues: [ready, stale] } })
  assert.deepEqual(
    rule.run(w(CUT)).map((a) => (a.kind === 'launch' ? a.issue : a.kind)),
    [7],
  )
  // With labels the source, the other way round.
  assert.deepEqual(
    rule.run(w(DUAL)).map((a) => (a.kind === 'launch' ? a.issue : a.kind)),
    [8],
  )
})

// --------------------------------------------------------------- routing

const relabel: Action = {
  kind: 'label',
  rule: 'triage-verdict',
  why: 'a verdict',
  gate: 'Triage verdict',
  target: { type: 'issue', repo: APP, number: 4 },
  add: ['type/bug', 'status/triaged'],
  remove: ['status/in-progress'],
}

test('routeStatus: off, the plan is as it was', () => {
  assert.deepEqual(routeStatus([relabel], OFF), [relabel])
  assert.deepEqual(routeStatus([relabel], config()), [relabel])
})

test('routeStatus, dual write: the label stays and a setStatus follows it', () => {
  const find = () => issue({ number: 4, labels: ['status/in-progress'], nodeId: 'I_4' })
  const out = routeStatus([relabel], DUAL, find)
  assert.deepEqual(
    out.map((a) => a.kind),
    ['label', 'setStatus'],
  )
  assert.deepEqual(out[0], relabel)
  assert.deepEqual(out[1], {
    kind: 'setStatus',
    rule: 'triage-verdict',
    why: 'a verdict',
    gate: 'Triage verdict',
    target: relabel.target,
    status: 'Triaged',
    contentId: 'I_4',
  })
  assert.match(describe(out[1]!), /status app#4 "Triaged", adding it to the project/)
})

test('routeStatus, cutover: status labels become a setStatus; type labels stay a label', () => {
  const find = () =>
    issue({ number: 4, labels: [], projectItemId: 'PVTI_4', projectStatus: 'In progress' })
  const out = routeStatus([relabel], CUT, find)
  assert.deepEqual(
    out.map((a) => [
      a.kind,
      a.kind === 'label' ? [a.add, a.remove] : a.kind === 'setStatus' ? a.status : '',
    ]),
    [
      ['label', [['type/bug'], []]],
      ['setStatus', 'Triaged'],
    ],
  )
  // A status-only change leaves no label action.
  const only: Action = { ...relabel, add: ['status/triaged'] } as Action
  assert.deepEqual(
    routeStatus([only], CUT, find).map((a) => a.kind),
    ['setStatus'],
  )
  // What the project shows already is not written again.
  const same = () =>
    issue({ number: 4, labels: [], projectItemId: 'PVTI_4', projectStatus: 'Triaged' })
  assert.deepEqual(
    routeStatus([only], CUT, same).map((a) => a.kind),
    [],
  )
})

test('routeStatus: one Status per item, the last change; a closed issue is Done', () => {
  const pause: Action = { ...relabel, add: ['status/paused'], remove: [] } as Action
  const out = routeStatus([relabel, pause], DUAL, () => issue({ number: 4, labels: [] }))
  const sets = out.filter((a) => a.kind === 'setStatus')
  assert.deepEqual(
    sets.map((a) => a.kind === 'setStatus' && a.status),
    ['Paused'],
  )
  const close: Action = {
    kind: 'closeIssue',
    rule: 'finished',
    why: 'its PR merged',
    gate: 'A PR merges',
    repo: APP,
    number: 11,
    reason: 'completed',
    comment: 'done',
  }
  assert.deepEqual(routeStatus([close], OFF), [close])
  assert.deepEqual(
    routeStatus([close], CUT).map((a) => (a.kind === 'setStatus' ? a.status : a.kind)),
    ['closeIssue', 'Done'],
  )
})

// ----------------------------------------------------------- the heartbeat

/** The app's read, with the verdict the second query brings for #42 (as heartbeat.test.ts). */
const repos = () => {
  const r = fixtureRepo(APP, 'graphql-app.json')
  const v = parseVerdicts(JSON.parse(readFixture('graphql-verdicts.json')).data).get(42)
  const i = r.issues.find((x) => x.number === 42)
  if (i && v) i.verdict = v
  return new Map([[APP, r]])
}

async function dryRun(c: Config) {
  const lines: string[] = []
  const out = await heartbeat({
    config: c,
    gh: new FakeGitHub(repos()),
    dbx: new FakeDiscobox(fixtureBoxes()),
    wakes: new MemoryWakeLog(),
    apply: false,
    now: NOW,
    print: (l) => lines.push(l),
  })
  return out.actions.map((a) => `${a.rule} ${a.kind}`)
}

test('the fixture heartbeat: off, exactly as with no project; dual adds a setStatus after each status label', async () => {
  const none = await dryRun(config())
  assert.deepEqual(await dryRun(OFF), none)
  const dual = await dryRun(DUAL)
  const labels = none.filter((s) => s.endsWith(' label'))
  assert.ok(labels.length > 0)
  // Every action as before, plus a setStatus for each status change.
  assert.deepEqual(
    dual.filter((s) => !s.endsWith(' setStatus')),
    none,
  )
  assert.ok(dual.includes('pr-in-review setStatus'))
  assert.ok(dual.includes('triage-verdict setStatus'))
  assert.ok(dual.includes('finished setStatus'), 'the closed issue goes to Done')
  const cut = await dryRun(CUT)
  // At cutover no status label is written: pr-in-review's labels are all status.
  assert.ok(!cut.includes('pr-in-review label'))
  assert.ok(cut.includes('pr-in-review setStatus'))
})

test('dual write, applied: the label goes on and the project item is added and set', async () => {
  const p = pr({ number: 30, nodeId: 'PR_30' })
  p.comments = [processCheck(p), review(p, 95)]
  const w = world({ config: DUAL, repo: { prs: [p] } })
  const { actions } = plan(
    w,
    RULES.filter((r) => r.name === 'pr-in-review'),
  )
  assert.deepEqual(
    actions.map((a) => a.kind),
    ['label', 'setStatus'],
  )
  const gh = new FakeGitHub()
  const fake = new FakeProject()
  const projects = new ProjectStatus(fake, { owner: 'example-org', number: 5 })
  const deps = { gh, dbx: new FakeDiscobox([]), wakes: new MemoryWakeLog(), projects }
  for (const a of actions) await execute(a, deps)
  assert.deepEqual(gh.calls, [['addLabels', APP, 30, ['status/in-review']]])
  assert.deepEqual(fake.calls, [
    ['field', 'example-org', 5],
    ['add', 'PVT_1', 'PR_30'],
    ['set', 'PVT_1', 'I_PR_30', 'F_status', 'o-rev'],
  ])
})

test('setStatus: an item in the project is set without adding; the field is looked up once', async () => {
  const fake = new FakeProject()
  const projects = new ProjectStatus(fake, { owner: 'example-org', number: 5 })
  await projects.set({ repo: APP, number: 1 }, 'Ready', { itemId: 'PVTI_1' })
  await projects.set({ repo: APP, number: 2 }, 'Done')
  assert.deepEqual(fake.calls, [
    ['field', 'example-org', 5],
    ['set', 'PVT_1', 'PVTI_1', 'F_status', 'o-ready'],
    ['contentId', APP, 2],
    ['add', 'PVT_1', 'C_2'],
    ['set', 'PVT_1', 'I_C_2', 'F_status', 'o-done'],
  ])
  await assert.rejects(projects.set({ repo: APP, number: 3 }, 'Nope'), /no Status option "Nope"/)
})

test('a setStatus with no project writer fails; on a closed PR it is refused', async () => {
  const a = routeStatus([relabel], CUT).find((x) => x.kind === 'setStatus')!
  await assert.rejects(
    execute(a, { gh: new FakeGitHub(), dbx: new FakeDiscobox([]), wakes: new MemoryWakeLog() }),
    /no project writer/,
  )
  const closed = {
    ...a,
    target: { type: 'pr', repo: APP, number: 9, state: 'MERGED' },
  } as unknown as Action
  const lines: string[] = []
  const r = await carryOut([closed], {
    guard: { config: CUT, runningWorkers: 0, runningTriage: 0 },
    apply: false,
    deps: { gh: new FakeGitHub(), dbx: new FakeDiscobox([]), wakes: new MemoryWakeLog() },
    print: (l) => lines.push(l),
    printErr: () => {},
  })
  assert.equal(r.refused.length, 1)
})

// --------------------------------------------------------------- the sync

test('project-sync: dual adds what is missing and sets back drift; cutover only adds, as New', () => {
  const missing = issue({ number: 1, labels: ['status/ready'], nodeId: 'I_1' })
  const fresh = issue({ number: 2, labels: [], nodeId: 'I_2' })
  const drift = issue({
    number: 3,
    labels: ['status/blocked'],
    nodeId: 'I_3',
    projectItemId: 'PVTI_3',
    projectStatus: 'Ready',
  })
  const same = issue({
    number: 4,
    labels: ['status/triaged'],
    nodeId: 'I_4',
    projectItemId: 'PVTI_4',
    projectStatus: 'Triaged',
  })
  const unread = issue({ number: 5, labels: ['status/ready'] })
  const p = pr({ number: 6, labels: ['status/in-review'], nodeId: 'PR_6' })
  const w = (c: Config) =>
    world({ config: c, repo: { issues: [missing, fresh, drift, same, unread], prs: [p] } })
  const show = (as: Action[]) =>
    as.map((a) =>
      a.kind === 'setStatus' ? `${a.target.number} ${a.status} ${a.itemId ?? '+'}` : a.kind,
    )
  assert.deepEqual(syncActions(w(OFF)), [])
  assert.deepEqual(show(syncActions(w(DUAL))), [
    '1 Ready +',
    '2 New +',
    '3 Blocked PVTI_3',
    '6 In review +',
  ])
  // Project mode never reads status labels: what is missing goes in as New.
  assert.deepEqual(show(syncActions(w(CUT))), ['1 New +', '2 New +', '6 New +'])
  // The heartbeat rule is batched; the command isn't.
  assert.equal(syncActions(w(DUAL), { limit: 2 }).length, 2)
  // A dry run with the project off computes as dual write.
  assert.equal(statusMode(syncConfig(OFF)), 'dual')
  assert.equal(statusMode(syncConfig(CUT)), 'project')
})

test('project-sync: closed and merged items in watched repositories go to Done', () => {
  const out = doneActions(
    [
      { id: 'A', status: 'In review', repo: APP, number: 1, state: 'MERGED' },
      { id: 'B', status: 'Done', repo: APP, number: 2, state: 'CLOSED' },
      { id: 'C', status: 'Ready', repo: APP, number: 3, state: 'OPEN' },
      { id: 'D', status: '', repo: 'elsewhere/x', number: 4, state: 'CLOSED' },
    ],
    [APP],
  )
  assert.deepEqual(
    out.map((a) => (a.kind === 'setStatus' ? [a.itemId, a.status] : [])),
    [['A', 'Done']],
  )
})

// --------------------------------------------------------------- launches

test('a launch at cutover sets In progress in the project, not the labels', () => {
  const args = launchArgs({ skill: 'deliver-issue', repo: APP, issue: 5 })
  const d = detail({ labels: ['status/triaged'], projectItemId: 'PVTI_5', projectStatus: 'Ready' })
  const off = planLaunch(args, facts({ issue: d })).plan
  assert.deepEqual(off.relabel, { remove: ['status/ready', 'status/triaged'] })
  const cut = planLaunch(args, facts({ issue: d }, CUT)).plan
  assert.deepEqual(cut.relabel, {
    remove: ['status/ready'],
    project: 'project',
    itemId: 'PVTI_5',
  })
  assert.match(
    describePlan(cut).at(-1) ?? '',
    /status example-org\/app#5 "In progress" in the Factory project/,
  )
  const dual = planLaunch(args, facts({ issue: d }, DUAL)).plan
  assert.match(
    describePlan(dual).at(-1) ?? '',
    /\+status\/in-progress -status\/ready -status\/triaged, set its project Status "In progress"/,
  )
})

test('a cutover read: the waiting issues are the ones the project shows Waiting external', async () => {
  const item = (status: string) => ({
    nodes: [
      {
        id: `PVTI_${status}`,
        project: { number: 5, owner: { login: 'example-org' } },
        fieldValueByName: { name: status },
      },
    ],
  })
  const node = (n: number, labels: string[], status: string) => ({
    number: n,
    id: `I_${n}`,
    labels: { nodes: labels.map((name) => ({ name })) },
    projectItems: item(status),
    statusEvents: { nodes: [] },
  })
  const answers = [
    { data: { repository: { issues: { totalCount: 3 }, pullRequests: { totalCount: 1 } } } }, // the counts that size the read
    {
      data: {
        repository: {
          labels: { nodes: [] },
          pullRequests: { nodes: [] },
          issues: {
            nodes: [node(1, [], 'Waiting external'), node(2, ['status/waiting-external'], 'Ready')],
          },
        },
        // The label search still finds #2: it isn't waiting any more.
        waiting: { nodes: [{ number: 2, author: { login: 'x' } }] },
      },
    },
    {
      data: {
        repository: {
          w1: {
            number: 1,
            id: 'I_1',
            author: { login: 'a-reporter' },
            comments: { nodes: [] },
            timelineItems: { nodes: [] },
            projectItems: item('Waiting external'),
            statusEvents: {
              nodes: [
                {
                  createdAt: '2026-12-01T00:00:00Z',
                  status: 'Waiting external',
                  previousStatus: 'New',
                  actor: { login: 'the-bot' },
                  project: { number: 5, owner: { login: 'example-org' } },
                },
              ],
            },
          },
        },
      },
    },
  ]
  const seen: string[] = []
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    seen.push(JSON.parse(String(init.body)).query as string)
    return Promise.resolve(new Response(JSON.stringify(answers.shift()), { status: 200 }))
  }) as typeof fetch
  const r = await new FetchGitHub('t', projectRead(CUT)).readRepo(APP, [])
  assert.equal(seen.length, 3)
  assert.match(seen[0] ?? '', /totalCount/)
  assert.match(seen[1] ?? '', /statusEvents: timelineItems/)
  // Project mode reads waiting issues from the board, not a label search.
  assert.doesNotMatch(seen[1] ?? '', /waiting: search/)
  assert.match(seen[2] ?? '', /w1: issue\(number:1\)/)
  assert.doesNotMatch(seen[2] ?? '', /w2:/)
  assert.deepEqual(
    r.waiting.map((i) => [i.number, statusEventsOf(CUT, i).map((e) => e.label)]),
    [[1, ['status/waiting-external']]],
  )
  assert.equal(r.issues.find((i) => i.number === 2)?.projectStatus, 'Ready')
})

// ------------------------------------------------------------- item-status

test('statusNamed: an option in any case, its label, or its dashed form', () => {
  assert.equal(statusNamed('In review'), 'In review')
  assert.equal(statusNamed('in review'), 'In review')
  assert.equal(statusNamed('status/in-review'), 'In review')
  assert.equal(statusNamed('needs-decision'), 'Needs decision')
  assert.equal(statusNamed('done'), 'Done')
  assert.equal(statusNamed('New'), 'New')
  assert.equal(statusNamed('status/new'), undefined)
  assert.equal(statusNamed('bogus'), undefined)
})

class FakeItems extends FakeProject implements ItemStatusReader {
  private readonly items: Record<string, ItemStatus>
  constructor(items: Record<string, ItemStatus>) {
    super()
    this.items = items
  }
  itemStatus(repo: string, number: number) {
    return Promise.resolve(this.items[`${repo}#${number}`]!)
  }
}

const runItemStatus = async (
  c: Config,
  gh: FakeItems,
  ref: string,
  status: string | undefined,
  apply: boolean,
) => {
  const out: string[] = []
  const code = await itemStatus({
    config: c,
    gh,
    ref,
    status,
    apply,
    print: (l) => out.push(l),
    printErr: (l) => out.push(`ERR ${l}`),
  })
  return { code, out }
}

test('item-status reads, dry-runs and sets one item; a missing one is added first', async () => {
  const gh = new FakeItems({
    'example-org/app#1': {
      nodeId: 'C_1',
      labels: ['status/triaged'],
      itemId: 'I_1',
      status: 'Triaged',
    },
    'example-org/app#2': { nodeId: 'C_2', labels: ['status/ready', 'type/bug'] },
  })
  let r = await runItemStatus(CUT, gh, 'example-org/app#1', undefined, false)
  assert.deepEqual(r.out, ['example-org/app#1: "Triaged"'])
  r = await runItemStatus(CUT, gh, 'example-org/app#2', undefined, false)
  assert.deepEqual(r.out, ['example-org/app#2: not in the project (labels: status/ready)'])
  r = await runItemStatus(CUT, gh, 'example-org/app#1', 'ready', false)
  assert.deepEqual(r.out, ['example-org/app#1: Status "Triaged" -> "Ready"'])
  assert.deepEqual(gh.calls, [])
  r = await runItemStatus(CUT, gh, 'example-org/app#1', 'Ready', true)
  assert.equal(r.code, 0)
  assert.deepEqual(gh.calls.at(-1), ['set', 'PVT_1', 'I_1', 'F_status', 'o-ready'])
  r = await runItemStatus(CUT, gh, 'example-org/app#2', 'status/in-review', true)
  assert.deepEqual(gh.calls.slice(-2), [
    ['add', 'PVT_1', 'C_2'],
    ['set', 'PVT_1', 'I_C_2', 'F_status', 'o-rev'],
  ])
})

test('item-status: already there, a bad Status, a bad ref, and the project off', async () => {
  const gh = new FakeItems({
    'example-org/app#1': { nodeId: 'C_1', labels: [], itemId: 'I_1', status: 'Ready' },
  })
  assert.deepEqual((await runItemStatus(CUT, gh, 'example-org/app#1', 'Ready', true)).out, [
    'example-org/app#1: already "Ready" (--restamp sets it again)',
  ])
  assert.equal((await runItemStatus(CUT, gh, 'example-org/app#1', 'Soon', true)).code, 2)
  assert.equal((await runItemStatus(CUT, gh, 'app#1', 'Ready', true)).code, 2)
  const off = await runItemStatus(OFF, gh, 'example-org/app#1', 'In review', true)
  assert.equal(off.code, 1)
  assert.match(off.out.at(-1)!, /not applied/)
  assert.deepEqual(gh.calls, [])
})

test('at cutover, a sponsorship given with the label before it still counts; the newest person wins', () => {
  const i = {
    labels: [],
    assignees: ['a-dev', 'b-dev'],
    projectItemId: 'PVTI_1',
    // Dual write moved the card as the bot; the person put the label on.
    labelEvents: [{ label: 'status/ready', at: '2026-12-10T00:00:00Z', by: 'a-dev' }],
    statusEvents: [
      { status: 'Ready', previous: 'Triaged', at: '2026-12-10T00:00:01Z', by: 'the-bot' },
    ],
  }
  assert.equal(sponsorOf(i, 'the-bot', 'project'), 'a-dev')
  // A later move to Ready by another assignee is newer.
  const moved = {
    ...i,
    statusEvents: [
      ...i.statusEvents,
      { status: 'Ready', previous: 'Blocked', at: '2026-12-17T00:00:00Z', by: 'b-dev' },
    ],
  }
  assert.equal(sponsorOf(moved, 'the-bot', 'project'), 'b-dev')
  // Not in the project yet: its labels, as before.
  assert.equal(sponsorOf({ ...i, projectItemId: undefined }, 'the-bot', 'project'), 'a-dev')
  // Nobody but the bot: no sponsor, and the reason speaks of the project.
  assert.match(
    unsponsored({ ...i, labelEvents: [] }, 'the-bot', 'project') ?? '',
    /not moved to Ready by one of its assignees/,
  )
})

// --------------------------------------------------------------- cutoverAt

test('cutoverAt: label events before it, the project from it on; a bad one fails', () => {
  const i = {
    projectItemId: 'PVTI_1',
    labelEvents: [
      { label: 'status/needs-decision', at: '2026-12-01T00:00:00Z', by: 'the-bot' },
      { label: 'status/needs-input', at: '2026-12-18T00:00:00Z', by: 'a-dev' },
    ],
    statusEvents: [
      // The migration copied the label as the bot.
      { status: 'Needs decision', previous: '', at: '2026-12-16T19:30:00Z', by: 'the-bot' },
      { status: 'Ready', previous: 'Needs decision', at: '2026-12-20T00:00:00Z', by: 'a-dev' },
    ],
  }
  assert.deepEqual(
    statusEventsIn('project', i).map((e) => e.at),
    ['2026-12-16T19:30:00Z', '2026-12-20T00:00:00Z'],
  )
  assert.deepEqual(
    statusEventsIn('project', i, '2026-12-17T00:00:00Z').map((e) => [e.label, e.at]),
    [
      ['status/needs-decision', '2026-12-01T00:00:00Z'],
      ['status/ready', '2026-12-20T00:00:00Z'],
    ],
  )
  // Labels the source, or not in the project: the labels, whatever cutoverAt says.
  assert.equal(statusEventsIn('labels', i, '2026-12-17T00:00:00Z').length, 2)
  const yaml = (at: string) =>
    readFixture('manager.yaml').replace(
      /^github:\n/m,
      `github:\n  project:\n    owner: o\n    number: 5\n    statusWrite: true\n    statusSource: project\n    cutoverAt: ${at}\n`,
    )
  const c = parseConfig(yaml('"2026-12-17T00:00:00Z"'))
  assert.equal(c.github.project?.cutoverAt, '2026-12-17T00:00:00Z')
  assert.equal(projectRead(c)?.cutoverAt, '2026-12-17T00:00:00Z')
  assert.throws(() => parseConfig(yaml('"yesterday"')), ConfigError)
})

test('cutoverAt: an owner answer from before the migration copy is still flagged', () => {
  const at = (cutoverAt?: string) =>
    config((c) => {
      c.github.project = {
        owner: 'example-org',
        number: 5,
        statusWrite: true,
        statusSource: 'project',
        ...(cutoverAt ? { cutoverAt } : {}),
      }
    })
  const i = issue({
    number: 3,
    labels: ['status/needs-decision'],
    labelEvents: [{ label: 'status/needs-decision', at: '2026-12-01T00:00:00Z' }],
    projectItemId: 'PVTI_3',
    projectStatus: 'Needs decision',
    statusEvents: [
      { status: 'Needs decision', previous: '', at: '2026-12-16T19:30:00Z', by: 'the-bot' },
    ],
    comments: [{ author: config().owner, at: '2026-12-10T00:00:00Z' }],
  })
  const rule = RULES.find((r) => r.name === 'owner-answer')!
  const flags = (c: Config) => rule.run(world({ config: c, repo: { issues: [i] } })).length
  // Without it, the migration's copy hides the answer; with it, it's seen.
  assert.equal(flags(at()), 0)
  assert.equal(flags(at('2026-12-17T00:00:00Z')), 1)
})

test('statusWord: the label with labels the source, the option at cutover', () => {
  assert.equal(statusWord(DUAL, 'status/ready'), 'status/ready')
  assert.equal(statusWord(CUT, 'status/ready'), 'Ready')
  assert.equal(statusWord(CUT, 'status/needs-input'), 'Needs input')
  assert.equal(statusWord(CUT, 'type/bug'), 'type/bug')
})

test('item-status --restamp sets the same Status again, through Paused', async () => {
  const gh = new FakeItems({
    'example-org/app#1': { nodeId: 'C_1', labels: [], itemId: 'I_1', status: 'Needs input' },
  })
  const out: string[] = []
  const code = await itemStatus({
    config: CUT,
    gh,
    ref: 'example-org/app#1',
    status: 'Needs input',
    apply: true,
    restamp: true,
    print: (l) => out.push(l),
    printErr: (l) => out.push(`ERR ${l}`),
  })
  assert.equal(code, 0)
  assert.match(out[0] ?? '', /set again, through "Paused"/)
  assert.equal(gh.calls.filter((c) => c[0] === 'set').length, 2)
})
