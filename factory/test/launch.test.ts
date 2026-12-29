// factory launch's plan: every refusal docs/gates.md and manager.yaml call
// for, the pool matrix scripts/launch had, and what a launch tags and labels.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Config } from '../src/config.ts'
import type { Box } from '../src/discobox.ts'
import type { LaunchArgs, LaunchFacts } from '../src/launch.ts'
import {
  LaunchRefusal,
  LaunchUsageError,
  choosePool,
  describePlan,
  launchArgs,
  planLaunch,
} from '../src/launch.ts'
import { APP, box, config, detail, facts } from './helpers.ts'

const deliver = (over: Partial<LaunchArgs> = {}) =>
  launchArgs({ skill: 'deliver-issue', repo: APP, issue: 5, ...over })

const reasons = (a: LaunchArgs, f: LaunchFacts) => planLaunch(a, f).refusals.map((r) => r.reason)

const up = (tags: Record<string, string>, over: Partial<Box> = {}) =>
  box(tags, { state: 'running', agent: 'working', ...over })

const cfg = (f: (w: Config['workers'], c: Config) => void) => config((c) => f(c.workers, c))

// ------------------------------------------------------------------ the plan

test('a plain deliver launch: the command, the tags, and in progress after', () => {
  const { plan, refusals } = planLaunch(deliver(), facts({ issue: detail() }))
  assert.deepEqual(refusals, [])
  assert.deepEqual(plan.runArgs, [
    '-d',
    '-H',
    'claude-code',
    '--skills',
    '/m/worker-skills',
    '--bind',
    'github-bot:GH_TOKEN,policy=roles/github-deliver.json,owner=example-org,repo=app,forkOwner=the-bot',
    'https://github.com/example-org/app.git@main',
    '-p',
    'Deliver issue #5 in example-org/app.',
  ])
  assert.deepEqual(plan.tags, {
    repo: APP,
    job: 'deliver',
    issue: '5',
    fork: 'the-bot',
    base: 'main',
  })
  assert.equal(plan.description, 'app#5: an issue')
  assert.deepEqual(plan.relabel, { remove: ['status/ready'] })
  assert.match(describePlan(plan)[0] ?? '', /^pool=default harness=claude-code job=deliver/)
})

test('exactly one status label: every other status comes off with in progress', () => {
  const { plan } = planLaunch(
    launchArgs({ skill: 'propose-adr', repo: APP, issue: 5 }),
    facts({ issue: detail({ labels: ['status/triaged', 'type/feature'] }) }),
  )
  assert.equal(plan.job, 'adr')
  assert.deepEqual(plan.relabel, { remove: ['status/ready', 'status/triaged'] })
})

test('triage takes no fork and moves no label; --no-label keeps a deliver issue as it is', () => {
  const t = planLaunch(launchArgs({ skill: 'triage-issue', repo: APP, issue: 5 }), facts()).plan
  assert.equal(t.fork, '')
  assert.equal(t.tags.fork, undefined)
  assert.equal(t.relabel, undefined)
  assert.ok(!t.runArgs.join(' ').includes('forkOwner'))
  assert.equal(planLaunch(deliver({ noLabel: true }), facts()).plan.relabel, undefined)
})

test('role none binds nothing; --no-source, -i and --bind go through', () => {
  const { plan } = planLaunch(
    launchArgs({
      skill: 'cut-release',
      repo: APP,
      prompt: '/cut-release v1.0.0',
      noSource: true,
      includes: ['example-org/tools@main'],
      binds: ['prov-1:PROV_KEY@*.prov.example'],
    }),
    facts(),
  )
  assert.equal(plan.job, 'tag')
  assert.deepEqual(plan.runArgs.slice(5), [
    '--bind',
    'prov-1:PROV_KEY@*.prov.example',
    '--no-source',
    '-i',
    'https://github.com/example-org/tools@main',
    '-p',
    '/cut-release v1.0.0',
  ])
})

test('an issue still labelled adr-fast-track gets the plain prompt: there is no fast track (owner, 2026-12-11)', () => {
  const left = planLaunch(deliver(), facts({ issue: detail({ labels: ['adr-fast-track'] }) })).plan
  assert.ok(left.runArgs.includes(`Deliver issue #5 in ${APP}.`))
  const plain = planLaunch(deliver(), facts({ issue: detail() })).plan
  assert.ok(plain.runArgs.includes(`Deliver issue #5 in ${APP}.`))
  const given = planLaunch(
    deliver({ prompt: 'Rebase it.' }),
    facts({ issue: detail({ labels: ['adr-fast-track'] }) }),
  ).plan
  assert.ok(given.runArgs.includes('Rebase it.'))
})

test('harness: bug fixes run bugHarness, a repository harness wins, --harness over all', () => {
  const c = cfg((w, c) => {
    w.bugHarness = 'bug-h'
    c.repos[1]!.harness = 'repo-h'
  })
  const bug = facts({ issue: detail({ labels: ['type/flake'] }) }, c)
  assert.equal(planLaunch(deliver(), bug).plan.harness, 'bug-h')
  assert.equal(planLaunch(deliver(), bug).plan.bugFix, true)
  assert.equal(planLaunch(deliver(), facts({ issue: detail() }, c)).plan.harness, 'claude-code')
  assert.equal(
    planLaunch(launchArgs({ skill: 'fix-ci', repo: APP, prompt: 'Fix CI.' }), facts({}, c)).plan
      .harness,
    'bug-h',
  )
  const tools = launchArgs({ skill: 'fix-ci', repo: 'example-org/tools', prompt: 'Fix CI.' })
  assert.equal(planLaunch(tools, facts({}, c)).plan.harness, 'repo-h')
  assert.equal(planLaunch({ ...tools, harness: 'mine' }, facts({}, c)).plan.harness, 'mine')
})

test('harness: the factory boxes run processHarness, whatever the workers run', () => {
  const c = cfg((w) => {
    w.harness = 'codex'
  })
  for (const skill of ['merge-gate', 'merge-queue', 'pr-check', 'norm']) {
    const a = launchArgs({ skill, repo: APP, noSource: true, prompt: `/${skill}` })
    const f = facts({ skillRole: (k) => (k === skill ? 'github-triage' : undefined) }, c)
    assert.equal(planLaunch(a, f).plan.harness, 'process-h', skill)
  }
  assert.equal(planLaunch(deliver(), facts({ issue: detail() }, c)).plan.harness, 'codex')
})

test('a feature track whose epic lists the issue gives the base; #50 is not #5', () => {
  const c = cfg((_, c) => {
    c.tracks = [{ repo: APP, branch: 'track/console', epic: 9 }]
  })
  const listed = planLaunch(deliver(), facts({ epics: new Map([[9, '- [ ] #5\n- [ ] #6']]) }, c))
  assert.equal(listed.plan.base, 'track/console')
  assert.equal(listed.plan.track, 9)
  assert.ok(listed.plan.runArgs.includes('https://github.com/example-org/app.git@track/console'))
  const other = planLaunch(deliver(), facts({ epics: new Map([[9, '- [ ] #50']]) }, c))
  assert.equal(other.plan.base, 'main')
  assert.equal(planLaunch(deliver({ base: 'b' }), facts({}, c)).plan.base, 'b')
})

// --------------------------------------------------------------- usage errors

test('a launch that cannot be built as asked is a usage error, not a refusal', () => {
  const bad: [Partial<LaunchArgs>, RegExp][] = [
    [{ skill: 'no-such-skill' }, /no worker skill/],
    [{ repo: 'example-org/elsewhere' }, /not in manager.yaml's repos/],
    [{ repo: '' }, /--repo is required/],
    [{ skill: 'no-role' }, /names no discobox.role/],
    [{ role: 'github-admin' }, /no roles\/github-admin.json/],
    [{ skill: 'pr-check' }, /no default prompt for pr-check/],
    [{ issue: undefined }, /give -p PROMPT/],
    [{ prompt: 'x'.repeat(257) }, /over 256 bytes/],
    [{ binds: ['secret:VAR'] }, /name the hosts or the routes/],
    [{ includes: ['tools'] }, /-i takes OWNER\/REPO/],
  ]
  for (const [over, msg] of bad) {
    assert.throws(
      () => planLaunch(deliver(over), facts()),
      (e: unknown) => e instanceof LaunchUsageError && msg.test(e.message),
      JSON.stringify(over),
    )
  }
})

// ------------------------------------------------------------------ refusals

test('workers.stopped refuses every launch, --ignore-pause or not', () => {
  const f = facts(
    {},
    cfg((w) => (w.stopped = true)),
  )
  const r = planLaunch(deliver({ ignorePause: true }), f).refusals
  assert.deepEqual(
    r.map((x) => [x.reason, x.cites]),
    [['stopped', 'manager.yaml workers.stopped']],
  )
  assert.ok(r[0] instanceof LaunchRefusal)
})

test('workers.paused refuses outside pausedExcept; --ignore-pause is the owner asking', () => {
  const c = cfg((w) => {
    w.paused = true
    w.pausedExcept = [5]
  })
  assert.deepEqual(reasons(deliver(), facts({}, c)), [])
  assert.deepEqual(reasons(deliver({ issue: 6 }), facts({}, c)), ['paused'])
  assert.deepEqual(reasons(deliver({ issue: 6, ignorePause: true }), facts({}, c)), [])
  // No issue at all (a long-lived box): refused too, as the script did.
  const pr = launchArgs({ skill: 'pr-check', repo: APP, prompt: '/pr-check', noSource: true })
  assert.deepEqual(reasons(pr, facts({}, c)), ['paused'])
  assert.match(planLaunch(deliver({ issue: 6 }), facts({}, c)).refusals[0]!.message, /\(5\)/)
})

test('a dirty or unpushed checkout refuses (workers install skills from the pushed main)', () => {
  assert.deepEqual(reasons(deliver(), facts({ checkout: { clean: false, atOriginMain: false } })), [
    'dirty',
  ])
  assert.deepEqual(reasons(deliver(), facts({ checkout: { clean: true, atOriginMain: false } })), [
    'unpushed',
  ])
})

test('no single delegated GitHub secret refuses', () => {
  const { plan, refusals } = planLaunch(deliver(), facts({ ghSecret: '' }))
  assert.deepEqual(
    refusals.map((r) => r.reason),
    ['credential'],
  )
  assert.ok(plan.runArgs.some((a) => a.startsWith('<no GitHub secret>:GH_TOKEN')))
})

test('workers.max counts running workers this manager created, ad-hoc and prototype included', () => {
  const c = cfg((w) => (w.max = 3))
  const boxes = [up({ job: 'deliver', issue: '1' }), up({ job: 'adhoc' }), up({ job: 'prototype' })]
  const r = planLaunch(deliver(), facts({ boxes }, c)).refusals
  assert.deepEqual(
    r.map((x) => [x.reason, x.cites]),
    [['max', 'manager.yaml workers.max']],
  )
  assert.match(r[0]!.message, /3 workers running or starting, workers.max is 3/)
})

test('workers.max: stopped boxes, long-lived boxes and the owner’s hand-made boxes do not count', () => {
  const c = cfg((w) => (w.max = 2))
  const boxes = [
    up({ job: 'deliver', issue: '1' }),
    box({ job: 'deliver', issue: '2' }),
    box({ job: 'deliver', issue: '3' }, { state: 'suspended' }),
    up({ job: 'pr-check' }),
    up({ job: 'norm' }),
    up({ job: 'deliver', issue: '4' }, { createdBy: '' }),
    up({ job: 'deliver', issue: '6' }, { state: 'starting' }),
  ]
  assert.deepEqual(reasons(deliver(), facts({ boxes }, c)), ['max'])
  assert.deepEqual(reasons(deliver(), facts({ boxes: boxes.slice(0, 6) }, c)), [])
})

test('workers.max does not hold back a long-lived box', () => {
  const c = cfg((w) => (w.max = 1))
  const pr = launchArgs({ skill: 'pr-check', repo: APP, prompt: '/pr-check', noSource: true })
  assert.deepEqual(reasons(pr, facts({ boxes: [up({ job: 'deliver', issue: '1' })] }, c)), [])
})

test('workers.triageMax counts triage boxes', () => {
  const c = cfg((w) => (w.triageMax = 2))
  const boxes = [up({ job: 'triage', issue: '1' }), up({ job: 'triage', issue: '2' })]
  const t = launchArgs({ skill: 'triage-issue', repo: APP, issue: 5 })
  const r = planLaunch(t, facts({ boxes }, c)).refusals
  assert.deepEqual(
    r.map((x) => x.reason),
    ['triageMax'],
  )
  assert.match(r[0]!.message, /2 triage workers running or starting, workers.triageMax is 2/)
  assert.deepEqual(reasons(deliver(), facts({ boxes }, c)), [])
})

test('one worker per issue: any live box tagged with it refuses; archived ones do not', () => {
  const held = [box({ job: 'deliver', issue: '5' }, { state: 'suspended' })]
  const r = planLaunch(deliver(), facts({ boxes: held })).refusals
  assert.deepEqual(
    r.map((x) => x.reason),
    ['held'],
  )
  assert.match(r[0]!.message, /discobox:\/\/\/sbx_test\w+ \(deliver, suspended\)/)
  // A triage box still at work holds it too.
  assert.deepEqual(reasons(deliver(), facts({ boxes: [up({ job: 'triage', issue: '5' })] })), [
    'held',
  ])
  // A finished one (tagged ready), kept asleep until the issue closes
  // (owner, 2026-12-21), doesn't: its ADR or delivery worker starts.
  const kept = [box({ job: 'triage', issue: '5', ready: '' }, { state: 'suspended' })]
  assert.deepEqual(reasons(deliver(), facts({ boxes: kept })), [])
  const gone = [box({ job: 'deliver', issue: '5' }, { state: 'archived' })]
  assert.deepEqual(reasons(deliver(), facts({ boxes: gone })), [])
  // Archiving counts as archived: a box stuck on its way out holds nothing.
  const leaving = [box({ job: 'adr', issue: '5' }, { state: 'archiving' })]
  assert.deepEqual(reasons(deliver(), facts({ boxes: leaving })), [])
  // A stuck one reports its runtime state ready and shows archiving.
  const shown = [box({ job: 'adr', issue: '5' }, { state: 'ready', display: 'archiving' })]
  assert.deepEqual(reasons(deliver(), facts({ boxes: shown })), [])
  const elsewhere = [box({ job: 'deliver', issue: '5', repo: 'example-org/tools' })]
  assert.deepEqual(reasons(deliver(), facts({ boxes: elsewhere })), [])
})

test('the two validation boxes of one run share their issue', () => {
  const v = launchArgs({
    skill: 'validate-release',
    repo: APP,
    issue: 3,
    noSource: true,
    prompt: '/validate-release fresh v1.0.0',
  })
  const boxes = [up({ job: 'validate', issue: '3' })]
  assert.deepEqual(reasons(v, facts({ boxes })), [])
})

test('refusals are all reported together, for the dry run', () => {
  const c = cfg((w) => {
    w.stopped = true
    w.paused = true
  })
  const f = facts({ checkout: { clean: false, atOriginMain: true }, ghSecret: '' }, c)
  assert.deepEqual(reasons(deliver(), f), ['stopped', 'paused', 'dirty', 'credential'])
})

// ------------------------------------------------------------- the pool matrix

const pool = (a: LaunchArgs, f: LaunchFacts) => {
  const p = choosePool(a, f)
  return p.refusal ? `refused ${p.refusal.reason}: ${p.refusal.message}` : p.pool || 'local'
}

const locals = (n: number) =>
  Array.from({ length: n }, (_, i) => up({ job: 'deliver', issue: String(100 + i) }))

test('pool: a quiet host keeps every box local', () => {
  assert.equal(pool(deliver(), facts()), 'local')
})

test('pool: past localMax, load or disk, a worker job overflows', () => {
  const cases: [string, Partial<LaunchFacts>][] = [
    ['localMax', { boxes: locals(12) }],
    ['load', { host: { load1: 101.5, freeGiB: 200 } }],
    ['disk', { host: { load1: 5, freeGiB: 59 } }],
  ]
  for (const [name, f] of cases) {
    const p = choosePool(deliver(), facts(f))
    assert.equal(p.pool, 'overflow', name)
    assert.ok(p.why, name)
  }
  assert.match(choosePool(deliver(), facts({ boxes: locals(12) })).why, /12 worker boxes run here/)
})

test('pool: load is compared by its whole part, as the script did', () => {
  assert.equal(pool(deliver(), facts({ host: { load1: 100.9, freeGiB: 200 } })), 'local')
})

test('pool: localMax counts only local worker boxes that are up', () => {
  const boxes = [
    ...locals(11),
    up({ job: 'deliver', issue: '300' }, { pool: 'overflow' }),
    box({ job: 'deliver', issue: '301' }),
    up({ job: 'pr-check' }),
  ]
  assert.equal(pool(deliver(), facts({ boxes })), 'local')
  // A box the CLI gives no pool for is local.
  assert.equal(pool(deliver(), facts({ boxes: [...boxes, up({ job: 'triage' })] })), 'overflow')
})

test('pool: long-lived and other non-worker boxes stay local, and a busy host refuses them', () => {
  const pr = launchArgs({ skill: 'pr-check', repo: APP, prompt: '/pr-check', noSource: true })
  const busy = facts({ host: { load1: 300, freeGiB: 200 } })
  assert.match(pool(pr, busy), /^refused busy: load average 300 is above 100.*stays on this host/)
  assert.equal(pool(pr, facts()), 'local')
})

test('pool: an issue verified **live** stays local; so does --local', () => {
  const busy = { host: { load1: 300, freeGiB: 200 } }
  const live = facts({ ...busy, issue: detail({ body: 'Done when: verified **live**.' }) })
  assert.match(pool(deliver(), live), /refused busy: .*for a live run or #5/)
  assert.match(pool(deliver({ local: true }), facts(busy)), /refused busy/)
})

test('pool: no overflow pool and a busy host launches nothing', () => {
  const f = facts(
    { host: { load1: 300, freeGiB: 200 } },
    cfg((w) => (w.overflowPool = '')),
  )
  assert.match(pool(deliver(), f), /refused busy: .*workers.overflowPool is unset/)
})

test('pool: overflowFirst sends every worker box to the overflow pool, but not long-lived ones', () => {
  const c = cfg((w) => (w.overflowFirst = true))
  assert.equal(pool(deliver(), facts({}, c)), 'overflow')
  const pr = launchArgs({ skill: 'pr-check', repo: APP, prompt: '/pr-check', noSource: true })
  assert.equal(pool(pr, facts({}, c)), 'local')
})

test('pool: localClosed sends worker jobs to the overflow pool; long-lived and local-only jobs launch local', () => {
  const c = cfg((w) => (w.localClosed = true))
  assert.equal(pool(deliver(), facts({}, c)), 'overflow')
  assert.equal(pool(deliver({ ignoreLoad: true }), facts({}, c)), 'overflow')
  const pr = launchArgs({ skill: 'pr-check', repo: APP, prompt: '/pr-check', noSource: true })
  assert.equal(pool(pr, facts({}, c)), 'local') // long-lived boxes still launch here
  const live = launchArgs({
    skill: 'validate-release',
    repo: APP,
    issue: 3,
    noSource: true,
    prompt: '/validate-release fresh v1.0.0',
  })
  // a local-only job runs here, up to workers.localOnlyMax (2) besides long-lived boxes
  assert.equal(pool(live, facts({}, c)), 'local')
  const two = [
    up({ job: 'validate', issue: '3' }),
    up({ job: 'deliver', issue: '9' }),
    up({ job: 'merge-queue' }),
  ]
  assert.match(
    pool(live, facts({ boxes: two }, c)),
    /refused busy: 2 boxes besides the long-lived ones run on Default, and workers.localOnlyMax is 2/,
  )
  const elsewhere = [
    up({ job: 'validate', issue: '3' }),
    up({ job: 'deliver', issue: '9' }, { pool: 'overflow' }),
  ]
  assert.equal(pool(live, facts({ boxes: elsewhere }, c)), 'local')
  assert.match(
    pool(deliver({ pool: 'Default' }), facts({}, c)),
    /refused closed: .*no worker job launches on Default/,
  )
  // --owner-local: one job the owner allowed here, within localOnlyMax (#2359)
  assert.equal(pool(deliver({ ownerLocal: true }), facts({}, c)), 'local')
  assert.match(
    pool(deliver({ ownerLocal: true }), facts({ boxes: two }, c)),
    /refused busy: .*workers.localOnlyMax is 2/,
  )
  assert.equal(pool(deliver({ pool: 'other' }), facts({}, c)), 'other')
  const none = cfg((w) => {
    w.localClosed = true
    w.overflowPool = ''
  })
  assert.match(pool(deliver(), facts({}, none)), /refused closed: .*overflowPool is unset/)
})

test('pool: --pool picks it outright; --ignore-load stays local whatever the load', () => {
  const busy = facts({ host: { load1: 300, freeGiB: 1 }, lastLocalLaunch: 1_000_000 - 10 })
  assert.equal(pool(deliver({ pool: 'other' }), busy), 'other')
  assert.equal(pool(deliver({ ignoreLoad: true }), busy), 'local')
})

test('pool: inside localGapSeconds a worker job overflows and anything else waits', () => {
  const f = facts({ lastLocalLaunch: 1_000_000 - 60 })
  const p = choosePool(deliver(), f)
  assert.equal(p.pool, 'overflow')
  assert.match(p.why, /last local launch 60s ago \(gap 180s\)/)
  const pr = launchArgs({ skill: 'pr-check', repo: APP, prompt: '/pr-check', noSource: true })
  assert.match(pool(pr, f), /refused gap: last local launch was 60s ago/)
  assert.equal(pool(deliver(), facts({ lastLocalLaunch: 1_000_000 - 180 })), 'local')
})

test('an overflow launch passes --pool and tags the box with it', () => {
  const { plan } = planLaunch(deliver(), facts({ boxes: locals(12) }))
  assert.deepEqual(plan.runArgs.slice(5, 7), ['--pool', 'overflow'])
  assert.equal(plan.tags.pool, 'overflow')
  assert.match(describePlan(plan)[0] ?? '', /^pool=overflow \(12 worker boxes run here/)
})

test('a pool refusal is one of the plan’s refusals', () => {
  const pr = launchArgs({ skill: 'pr-check', repo: APP, prompt: '/pr-check', noSource: true })
  const r = planLaunch(pr, facts({ host: { load1: 300, freeGiB: 200 } })).refusals
  assert.deepEqual(
    r.map((x) => [x.reason, x.cites]),
    [['busy', 'Disk below `disk.minFreeGiB`, or load above `disk.maxLoad`']],
  )
})

test('validation boxes never overflow: validation runs on local hardware only (owner, 2026-12-01)', async () => {
  const { OVERFLOW_SKILLS } = await import('../src/launch.ts')
  for (const s of ['validate-release', 'validate-main-install'])
    assert.ok(!OVERFLOW_SKILLS.includes(s), s)
})

test('a rebase or CI-fix worker may start beside the issue’s old box, but not beside another of its kind', () => {
  const rebase = launchArgs({ skill: 'rebase-pr', repo: APP, issue: 5, prompt: 'Rebase PR #50.' })
  const old = [box({ job: 'deliver', issue: '5' }, { state: 'suspended' })]
  assert.deepEqual(reasons(rebase, facts({ boxes: old })), [])
  const twice = [...old, up({ job: 'rebase', issue: '5' })]
  assert.deepEqual(reasons(rebase, facts({ boxes: twice })), ['held'])
})

test('a private repository: no source, and a clone tag naming the base (2026-12-09)', () => {
  const c = cfg((_w, conf) => {
    conf.repos = conf.repos.map((r) => (r.name === APP ? { ...r, private: true } : r))
  })
  const { plan } = planLaunch(deliver(), facts({}, c))
  assert.ok(plan.runArgs.includes('--no-source'))
  assert.ok(!plan.runArgs.some((x) => x.startsWith('https://github.com/')))
  assert.equal(plan.tags.clone, 'main')
})

test('overflow: a new box goes to the free overflow pool with the fewest of ours (owner, 2026-12-10)', () => {
  const c = cfg((w) => {
    w.localClosed = true
    w.overflowPools = ['archil', 'boxd']
  })
  const two = [
    up({ job: 'deliver', issue: '1' }, { pool: 'archil' }),
    up({ job: 'deliver', issue: '2' }, { pool: 'archil' }),
    up({ job: 'deliver', issue: '3' }, { pool: 'boxd' }),
  ]
  assert.equal(pool(deliver(), facts({ boxes: two }, c)), 'boxd')
  assert.equal(pool(deliver(), facts({ boxes: [] }, c)), 'archil')
  // A held pool is skipped.
  assert.equal(pool(deliver(), { ...facts({ boxes: [] }, c), heldPools: ['archil'] }), 'boxd')
})

test("a repository's includes come in with every box for it, before the launch's own", () => {
  const { plan } = planLaunch(
    launchArgs({ skill: 'deliver-issue', repo: APP, issue: 5, includes: ['example-org/tools'] }),
    facts({
      issue: detail(),
      config: config((c) => {
        c.repos[0]!.includes = ['example-org/core', 'example-org/tools']
      }),
    }),
  )
  const args = plan.runArgs.join(' ')
  assert.ok(
    args.includes(
      '-i https://github.com/example-org/core -i https://github.com/example-org/tools -p',
    ),
    args,
  )
})

test('a security mirror box gets the mirror credential, never the ordinary secret (owner, 2026-12-29)', () => {
  const c = config((c) => {
    c.repos.push({
      name: 'example-org/app-security',
      defaultBranch: 'main',
      private: true,
      mirrorOf: APP,
    })
  })
  const binds = (a: LaunchArgs) => {
    const args = planLaunch(a, facts({ issue: detail() }, c)).plan.runArgs
    return args.flatMap((x, i) => (args[i - 1] === '--bind' ? [x] : []))
  }
  const sec = 'example-org/app-security'
  assert.deepEqual(binds(deliver({ repo: sec })), [
    'github-security:GH_TOKEN,policy=roles/github-security-work.json,owner=example-org,repo=app-security',
  ])
  assert.deepEqual(binds(launchArgs({ skill: 'triage-issue', repo: sec, issue: 5 })), [
    'github-security:GH_TOKEN,policy=roles/github-triage.json,owner=example-org,repo=app-security',
  ])
  assert.deepEqual(binds(launchArgs({ skill: 'transfer-fix', repo: sec, issue: 5 })), [
    'github-bot:GH_TOKEN,policy=roles/github-deliver.json,owner=example-org,repo=app,forkOwner=the-bot',
    'github-security:GH_SECURITY_TOKEN,policy=roles/github-security-work.json,owner=example-org,repo=app-security',
  ])
  // Its prompt always asks for the security skill, built or given.
  const prompt = (a: LaunchArgs) => {
    const args = planLaunch(a, facts({ issue: detail() }, c)).plan.runArgs
    return args[args.indexOf('-p') + 1]
  }
  assert.equal(
    prompt(deliver({ repo: sec })),
    'Deliver issue #5 in example-org/app-security. Load the security skill too.',
  )
  assert.equal(
    prompt(deliver({ repo: sec, prompt: 'Do X.' })),
    'Do X. Load the security skill too.',
  )
  assert.equal(prompt(deliver()), 'Deliver issue #5 in example-org/app.')
  // A mirror is private: its boxes clone it themselves.
  assert.ok(
    planLaunch(deliver({ repo: sec }), facts({ issue: detail() }, c)).plan.runArgs.includes(
      '--no-source',
    ),
  )
  // No other role reaches a mirror.
  assert.throws(
    () =>
      planLaunch(
        launchArgs({ skill: 'migrate-labels', repo: sec, prompt: 'x' }),
        facts({ issue: detail() }, c),
      ),
    /is a security mirror: role github-labels/,
  )
})
