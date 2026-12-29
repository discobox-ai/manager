// factory launch as a command: the old flags, the dry run, what --apply does
// after `discobox run` (tags, labels, the gap record), `launch next` end to
// end, and the parsers for what it reads.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { delegatedGitHubSecret, parseExports } from '../src/access.ts'
import type { LaunchDeps, System } from '../src/commands/launch.ts'
import {
  executeLaunch,
  frontmatterRole,
  launch,
  launchNext,
  parseLaunchArgv,
} from '../src/commands/launch.ts'
import type { Config } from '../src/config.ts'
import type { BoxLauncher } from '../src/discobox.ts'
import type { ExecResult } from '../src/exec.ts'
import type { IssueDetail, IssueReader, Queue } from '../src/github.ts'
import { parseIssueDetail, parseQueue } from '../src/github.ts'
import { LaunchUsageError, launchArgs, planLaunch } from '../src/launch.ts'
import { STATUS_LABELS, TYPE_LABELS } from '../src/next.ts'
import type { Box } from '../src/discobox.ts'
import {
  APP,
  FakeDiscobox,
  FakeGitHub,
  SPONSORED,
  box,
  config,
  detail,
  facts,
  readFixture,
} from './helpers.ts'

// ------------------------------------------------------------------- argv

test('the old scripts/launch flags parse; --dry-run is the default, --apply launches', () => {
  const p = parseLaunchArgv([
    'deliver-issue',
    '--repo',
    APP,
    '--issue',
    '5',
    '-p',
    'Deliver #5.',
    '--job',
    'deliver',
    '--role',
    'github-deliver',
    '--base',
    'b',
    '--harness',
    'h',
    '-i',
    'a/b',
    '--include',
    'c/d@v1',
    '--bind',
    's:V@h.example',
    '--no-source',
    '--no-label',
    '--pool',
    'p',
    '--local',
    '--ignore-load',
    '--ignore-pause',
    '--dry-run',
  ])
  assert.equal(p.apply, false)
  assert.equal(p.next, false)
  assert.deepEqual(p.args, {
    skill: 'deliver-issue',
    repo: APP,
    issue: 5,
    job: 'deliver',
    prompt: 'Deliver #5.',
    role: 'github-deliver',
    base: 'b',
    harness: 'h',
    includes: ['a/b', 'c/d@v1'],
    binds: ['s:V@h.example'],
    pool: 'p',
    noSource: true,
    noLabel: true,
    local: true,
    ignoreLoad: true,
    ignorePause: true,
  })
  assert.equal(parseLaunchArgv(['triage-issue', '--repo', APP, '--apply']).apply, true)
  assert.deepEqual(parseLaunchArgv(['next', '--apply']), { next: true, apply: true })
  // The old shim's --dry-run wins over --apply: a dry run never launches.
  assert.equal(parseLaunchArgv(['x', '--repo', APP, '--apply', '--dry-run']).apply, false)
})

test('bad argv is a usage error', () => {
  for (const argv of [
    ['deliver-issue', '--repo', APP, '--bogus'],
    ['deliver-issue', '--repo'],
    ['deliver-issue', '--issue', 'five'],
    [],
    ['a', 'b'],
    ['next', '--repo', APP],
  ]) {
    assert.throws(() => parseLaunchArgv(argv), LaunchUsageError, argv.join(' '))
  }
})

test('a skill names its role in its frontmatter', () => {
  const md =
    '---\nname: x\nmetadata:\n  discobox.role: github-deliver\n---\n\ndiscobox.role: nope\n'
  assert.equal(frontmatterRole(md), 'github-deliver')
  assert.equal(frontmatterRole('---\nname: x\n---\n'), '')
})

test('discobox-access: its exports, and the one delegated GitHub secret', () => {
  assert.deepEqual(parseExports("export A_KEY='a b'\nexport GH_TOKEN=tok\nnoise\n"), {
    A_KEY: 'a b',
    GH_TOKEN: 'tok',
  })
  const list = (creds: object[]) => JSON.stringify({ credentials: creds })
  const gh = { name: 'gh-bot', purpose: 'delegate', hosts: ['api.github.com', 'github.com'] }
  assert.equal(delegatedGitHubSecret(list([gh, { ...gh, purpose: 'use' }])), 'gh-bot')
  assert.equal(delegatedGitHubSecret(list([gh, { ...gh, name: 'two' }])), '')
  assert.equal(delegatedGitHubSecret(list([])), '')
  // The security mirrors' secret is bound by name to mirror boxes, never picked as the ordinary one.
  assert.equal(delegatedGitHubSecret(list([gh, { ...gh, name: 'github-security' }])), 'gh-bot')
})

test('the issue and queue reads parse GitHub’s answers', () => {
  const d = parseIssueDetail(APP, JSON.parse(readFixture('graphql-issue.json')).data)
  assert.equal(d.number, 42)
  assert.deepEqual(d.labels, ['status/ready', 'type/bug', 'priority/high'])
  assert.equal(d.milestone, 'v1.0')
  assert.ok(d.body.includes('**live**'))
  assert.equal(d.comments.length, 2)
  assert.deepEqual(d.refs, [
    {
      repo: APP,
      number: 50,
      state: 'MERGED',
      body: 'Part of #42.\n\nProposes ADR 0012.',
      files: ['docs/adr/0012-pool-store.md', 'docs/adr/README.md'],
    },
  ])
  const q = parseQueue(APP, [JSON.parse(readFixture('graphql-queue.json')).data])
  assert.equal(q.labels.length, 15)
  assert.deepEqual(
    q.issues.map((i) => [i.number, i.milestone, i.labels.length]),
    [
      [7, '', 3],
      [8, 'v1.0', 0],
    ],
  )
})

// -------------------------------------------------------------- the command

class FakeLauncher extends FakeDiscobox implements BoxLauncher {
  out: ExecResult = { code: 0, stdout: 'created sbx_testnew00001\n', stderr: '' }
  failTag = false
  run(args: string[], env: NodeJS.ProcessEnv) {
    this.calls.push(['run', args, env.GH_TOKEN])
    return Promise.resolve(this.out)
  }
  tag(id: string, tags: Record<string, string>, description?: string) {
    this.calls.push(['tag', id, tags, description])
    return this.failTag ? Promise.reject(new Error('409')) : Promise.resolve()
  }
}

class FakeReader extends FakeGitHub implements IssueReader {
  details = new Map<string, IssueDetail>()
  queues: Queue[] = []
  readIssue(repo: string, n: number) {
    const d = this.details.get(`${repo}#${n}`)
    return d ? Promise.resolve(d) : Promise.reject(new Error(`${repo}#${n}: 404`))
  }
  readQueue(repo: string) {
    const q = this.queues.find((x) => x.repo === repo)
    return q ? Promise.resolve(q) : Promise.resolve({ repo, labels: [], issues: [] })
  }
}

function fakeSystem(over: Partial<System> = {}): System & { recorded: number[] } {
  const f = facts()
  const recorded: number[] = []
  return {
    recorded,
    self: f.self,
    nowSec: () => f.nowSec,
    host: () => f.host,
    checkout: () => Promise.resolve(f.checkout),
    ghSecret: () => Promise.resolve(f.ghSecret),
    runEnv: () => Promise.resolve({ GH_TOKEN: 'test-token' }),
    lastLocalLaunch: () => undefined,
    recordLocalLaunch: (s) => recorded.push(s),
    skillRole: f.skillRole,
    roleExists: f.roleExists,
    skillsDir: f.skillsDir,
    ...over,
  }
}

function deps(opts: { boxes?: Box[]; config?: Config; sys?: Partial<System> } = {}): LaunchDeps & {
  dbx: FakeLauncher
  gh: FakeReader
  out: string[]
  err: string[]
  sys: ReturnType<typeof fakeSystem>
} {
  const out: string[] = []
  const err: string[] = []
  const gh = new FakeReader()
  gh.details.set(`${APP}#5`, detail())
  return {
    config: opts.config ?? config(),
    dbx: new FakeLauncher(opts.boxes ?? []),
    gh,
    sys: fakeSystem(opts.sys),
    print: (l) => out.push(l),
    printErr: (l) => err.push(l),
    out,
    err,
  }
}

const deliver = launchArgs({ skill: 'deliver-issue', repo: APP, issue: 5 })

test('a dry run prints the plan and launches nothing', async () => {
  const d = deps()
  assert.equal(await launch(deliver, d, { apply: false }), 0)
  assert.match(d.out[0] ?? '', /^pool=default harness=claude-code job=deliver/)
  assert.match(d.out[1] ?? '', /^discobox run -d -H claude-code/)
  assert.deepEqual(d.dbx.calls, [])
  assert.deepEqual(d.gh.calls, [])
})

test('--apply runs the box, tags it, moves its issue in progress naming the box', async () => {
  const d = deps()
  assert.equal(await launch(deliver, d, { apply: true }), 0)
  assert.deepEqual(d.dbx.calls[0]?.[0], 'run')
  assert.equal(d.dbx.calls[0]?.[2], 'test-token')
  assert.deepEqual(d.dbx.calls[1], [
    'tag',
    'sbx_testnew00001',
    { repo: APP, job: 'deliver', issue: '5', fork: 'the-bot', base: 'main' },
    'app#5: an issue',
  ])
  assert.deepEqual(d.gh.calls, [
    ['removeLabel', APP, 5, 'status/ready'],
    ['addLabels', APP, 5, ['status/in-progress']],
    [
      'comment',
      APP,
      5,
      '**In progress:** a `deliver` worker is on this issue in discobox:///sbx_testnew00001 (launched by the manager).',
    ],
  ])
  assert.deepEqual(d.sys.recorded, [1_000_000])
  assert.equal(d.out.at(-1), 'sbx_testnew00001')
})

test('any refusal: --apply launches nothing, and exits 1', async () => {
  const d = deps({ config: config((c) => (c.workers.stopped = true)) })
  assert.equal(await launch(deliver, d, { apply: true }), 1)
  assert.deepEqual(d.dbx.calls, [])
  assert.match(d.err.join('\n'), /refused: workers.stopped is true/)
})

test('one worker per issue, checked against a fresh ls before running', async () => {
  const d = deps({ boxes: [box({ job: 'deliver', issue: '5' })] })
  assert.equal(await launch(deliver, d, { apply: true }), 1)
  assert.deepEqual(d.dbx.calls, [])
})

test('an overflow launch records no local launch; triage moves no label', async () => {
  const d = deps({ config: config((c) => (c.workers.overflowFirst = true)) })
  await launch(launchArgs({ skill: 'triage-issue', repo: APP, issue: 5 }), d, { apply: true })
  assert.deepEqual(d.sys.recorded, [])
  assert.deepEqual(d.gh.calls, [])
  assert.equal((d.dbx.calls[1]?.[2] as Record<string, string>).pool, 'overflow')
})

test('a run that prints no box id: fail, and say a box may still exist', async () => {
  const d = deps()
  d.dbx.out = { code: 1, stdout: '', stderr: 'push rejected' }
  assert.equal(await launch(deliver, d, { apply: true }), 1)
  assert.match(d.err.join('\n'), /look in 'discobox ls' before launching again/)
  assert.deepEqual(d.gh.calls, [])
})

test('a run that errors but prints a box id still tags and labels it', async () => {
  const d = deps()
  d.dbx.out = { code: 1, stdout: 'sbx_testnew00002 created\n', stderr: 'decode error' }
  const { plan } = planLaunch(deliver, facts({ issue: detail() }))
  assert.deepEqual(await executeLaunch(plan, d), { id: 'sbx_testnew00002', ok: true })
  assert.equal(d.dbx.calls[1]?.[1], 'sbx_testnew00002')
})

test('a failed tag is reported, and the issue still says which box has it', async () => {
  const d = deps()
  d.dbx.failTag = true
  // A box was made: exit 3, so the launch runner doesn't make a second one.
  assert.equal(await launch(deliver, d, { apply: true }), 3)
  assert.match(d.err.join('\n'), /FAILED tag sbx_testnew00001: 409/)
  assert.equal(d.gh.calls.length, 3)
})

test('a box its pool never delivered source to is removed, and the launch says the pool is down', async () => {
  const d = deps()
  d.dbx.failTag = true
  d.dbx.out = {
    code: 1,
    stdout: '',
    stderr:
      'discobox sbx_testnew00001 is awaiting source; retry with ...: timed out waiting for pool source pull\n',
  }
  assert.equal(await launch(deliver, d, { apply: true }), 4)
  assert.ok(d.dbx.calls.some((c) => c[0] === 'rm' && c[1] === 'sbx_testnew00001'))
  assert.match(d.err.join('\n'), /removed sbx_testnew00001/)
  // Its issue isn't moved: no box holds it.
  assert.equal(d.gh.calls.length, 0)
})

// ---------------------------------------------------------------- launch next

const migrated = [...STATUS_LABELS, ...TYPE_LABELS]

test('launch next: picks by Next up, routes the skill, says why, and launches it', async () => {
  const d = deps()
  d.gh.queues = [
    {
      repo: APP,
      labels: migrated,
      issues: [
        {
          repo: APP,
          number: 5,
          title: 'held',
          author: 'x',
          createdAt: '2026-11-20T00:00:00Z',
          labels: ['status/ready', 'type/flake'],
          milestone: '',
          body: '',
          ...SPONSORED,
        },
        {
          repo: APP,
          number: 6,
          title: 'fast',
          author: 'x',
          createdAt: '2026-11-21T00:00:00Z',
          labels: ['status/ready', 'adr-fast-track', 'priority/high'],
          milestone: '',
          body: '',
          ...SPONSORED,
        },
        {
          repo: APP,
          number: 7,
          title: 'later',
          author: 'x',
          createdAt: '2026-11-21T00:00:00Z',
          labels: ['status/ready'],
          milestone: '',
          body: '',
          ...SPONSORED,
        },
      ],
    },
  ]
  d.dbx = new FakeLauncher([box({ job: 'deliver', issue: '5' })])
  d.gh.details.set(
    `${APP}#6`,
    detail({ number: 6, title: 'fast', labels: ['status/ready', 'adr-fast-track'] }),
  )
  assert.equal(await launchNext(d, true), 0)
  assert.match(
    d.out[0] ?? '',
    /^next: example-org\/app#6 \(fast\) gets deliver-issue: status\/ready;/,
  )
  assert.match(d.err.join('\n'), /skipped: 1 held by a live box/)
  // A leftover adr-fast-track label changes nothing (owner, 2026-12-11).
  const run = d.dbx.calls.find((c) => c[0] === 'run')?.[1] as string[]
  assert.match(run.at(-1) ?? '', /^Deliver issue #6 in example-org\/app\./)
})

test('launch next --repo --issue starts that issue, not the one ranked first (2026-12-09, vm#292)', async () => {
  const d = deps()
  const issue = (number: number, labels: string[]) => ({
    repo: APP,
    number,
    title: `i${number}`,
    author: 'x',
    createdAt: '2026-11-21T00:00:00Z',
    labels,
    milestone: '',
    body: '',
    ...SPONSORED,
  })
  d.gh.queues = [
    {
      repo: APP,
      labels: migrated,
      issues: [issue(6, ['status/ready', 'priority/high']), issue(7, ['status/ready'])],
    },
  ]
  d.gh.details.set(`${APP}#7`, detail({ number: 7, title: 'i7', labels: ['status/ready'] }))
  assert.equal(await launchNext(d, true, { repo: APP, issue: 7 }), 0)
  assert.match(d.out[0] ?? '', /^next: example-org\/app#7 /)
  assert.deepEqual(parseLaunchArgv(['next', '--repo', APP, '--issue', '7', '--apply']), {
    next: true,
    only: { repo: APP, issue: 7 },
    apply: true,
  })
  assert.throws(() => parseLaunchArgv(['next', '--repo', APP]), /together/)
  assert.deepEqual(
    parseLaunchArgv(['next', '--repo', APP, '--issue', '7', '--owner-go', '--apply']),
    { next: true, only: { repo: APP, issue: 7, ownerGo: true }, apply: true },
  )
  assert.throws(() => parseLaunchArgv(['next', '--owner-go']), /owner-go/)
  // An issue that can't start (here, not in the queue) is a failed launch.
  assert.equal(await launchNext(deps(), true, { repo: APP, issue: 99 }), 1)
})

test('launch next: nothing can start prints nothing on stdout and exits 0', async () => {
  const d = deps({
    config: config((c) => {
      c.workers.paused = true
      c.workers.pausedExcept = [99]
    }),
  })
  d.gh.queues = [
    {
      repo: APP,
      labels: migrated,
      issues: [
        {
          repo: APP,
          number: 5,
          title: 't',
          author: 'x',
          createdAt: '2026-11-20T00:00:00Z',
          labels: ['status/ready'],
          milestone: '',
          body: '',
          ...SPONSORED,
        },
      ],
    },
  ]
  assert.equal(await launchNext(d, true), 0)
  assert.deepEqual(d.out, [])
  assert.deepEqual(d.dbx.calls, [])
  assert.match(d.err.join('\n'), /1 outside workers.pausedExcept/)
})
