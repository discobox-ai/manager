import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockedStale } from '../src/rules/blocked-stale.ts'
import { ciFailed } from '../src/rules/ci-failed.ts'
import { missingLine, processMissing } from '../src/rules/process-missing.ts'
import { ownerPrComment } from '../src/rules/owner-pr-comment.ts'
import { processUnchecked } from '../src/rules/process-unchecked.ts'
import { followUpLine, prReview } from '../src/rules/pr-review.ts'
import { readyLaunch } from '../src/rules/ready-launch.ts'
import { wantInReview } from '../src/rules/pr-in-review.ts'
import { scoreLow } from '../src/rules/score-low.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { BOT, OWNER, SPONSORED, box, config, issue, pr, processCheck, world } from './helpers.ts'

const HEAD = '1234567890abcdef1234567890abcdef12345678'
const missing = (sha = HEAD) => ({
  author: BOT,
  at: '2026-11-29T09:00:00Z',
  body: `**Process check: missing** at \`${sha.slice(0, 7)}\`\n\n- Verify: PARTIAL`,
})

test('process-missing: a missing check at the head wakes the PR worker even when tagged ready, once per head (2026-12-08)', () => {
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const p = pr({ comments: [missing()] })
  const [a] = processMissing.run(world({ boxes: [ready], repo: { prs: [p] } }))
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.box.id, ready.id)
  assert.equal(a.line, missingLine(100, HEAD))
  const wakes = new MemoryWakeLog([`process-missing:${p.repo}#100@${HEAD}`])
  assert.deepEqual(processMissing.run(world({ wakes, boxes: [ready], repo: { prs: [p] } })), [])
})

test('process-missing: not for a passed check, an old head, a held worker; no worker is a flag', () => {
  const b = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const passed = pr({ comments: [missing(), processCheck(pr())] })
  assert.deepEqual(processMissing.run(world({ boxes: [b], repo: { prs: [passed] } })), [])
  const old = pr({ comments: [missing('abcdef0000000000000000000000000000000000')] })
  assert.deepEqual(processMissing.run(world({ boxes: [b], repo: { prs: [old] } })), [])
  const held = box({ issue: '7', pr: '100', job: 'deliver', 'needs-input': '' })
  assert.deepEqual(
    processMissing.run(world({ boxes: [held], repo: { prs: [pr({ comments: [missing()] })] } })),
    [],
  )
  const [f] = processMissing.run(world({ repo: { prs: [pr({ comments: [missing()] })] } }))
  assert.equal(f?.kind, 'flag')
})

test('process-missing: prefers the unheld box over a blocked rebase box on the same PR', () => {
  const rebase = box({ pr: '100', job: 'rebase', blocked: '' })
  const deliver = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const [a] = processMissing.run(
    world({ boxes: [rebase, deliver], repo: { prs: [pr({ comments: [missing()] })] } }),
  )
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.box.id, deliver.id)
})

test('ci-failed: a red PR whose rebase box is blocked wakes its ready deliver box (2026-12-08)', () => {
  const rebase = box({ pr: '100', job: 'rebase', blocked: '' })
  const deliver = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const [a] = ciFailed.run(
    world({ boxes: [rebase, deliver], repo: { prs: [pr({ ci: 'FAILURE' })] } }),
  )
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.box.id, deliver.id)
})

test('process-unchecked: a green ready PR with no check for its head after 2 hours is flagged; says launch when the repo has no pr-check box', () => {
  const p = pr({ headCommittedAt: '2026-11-29T09:00:00Z' })
  const [f] = processUnchecked.run(world({ repo: { prs: [p] } }))
  assert.ok(f?.kind === 'flag')
  assert.match(f.what, /has no pr-check box: launch one/)
  const checker = box({ job: 'pr-check' }, { state: 'running' })
  const [g] = processUnchecked.run(world({ boxes: [checker], repo: { prs: [p] } }))
  assert.ok(g?.kind === 'flag')
  assert.match(g.what, /pr-check box rescan/)
  for (const q of [
    pr({ headCommittedAt: '2026-11-29T11:00:00Z' }),
    pr({ headCommittedAt: '2026-11-29T09:00:00Z', comments: [missing()] }),
    pr({ headCommittedAt: '2026-11-29T09:00:00Z', comments: [processCheck(pr())] }),
    pr({ headCommittedAt: '2026-11-29T09:00:00Z', isDraft: true }),
    pr({ headCommittedAt: '2026-11-29T09:00:00Z', ci: 'FAILURE' }),
    pr({ headCommittedAt: '2026-11-29T09:00:00Z', files: ['docs/adr/0001-x.md'], changedFiles: 1 }),
  ])
    assert.deepEqual(processUnchecked.run(world({ repo: { prs: [q] } })), [])
})

test('blocked-stale: blocked for 3 days with no comment since is flagged; a recent label or comment is not', () => {
  const old = issue({
    number: 5,
    labels: ['status/blocked'],
    labelEvents: [{ label: 'status/blocked', at: '2026-11-20T00:00:00Z' }],
  })
  const [f] = blockedStale.run(world({ repo: { issues: [old] } }))
  assert.ok(f?.kind === 'flag')
  const fresh = { ...old, labelEvents: [{ label: 'status/blocked', at: '2026-11-28T00:00:00Z' }] }
  assert.deepEqual(blockedStale.run(world({ repo: { issues: [fresh] } })), [])
  const talked = { ...old, comments: [{ author: BOT, at: '2026-11-28T00:00:00Z' }] }
  assert.deepEqual(blockedStale.run(world({ repo: { issues: [talked] } })), [])
})

test('process-missing: a worker down on a closed Default pool is flagged for a new launch, not skipped', () => {
  const b = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const closed = config((c) => (c.workers.localClosed = true))
  const [f] = processMissing.run(
    world({ config: closed, boxes: [b], repo: { prs: [pr({ comments: [missing()] })] } }),
  )
  assert.ok(f?.kind === 'flag')
  assert.match(f.what, /down on Default .*launch a new worker/)
})

test('owner-pr-comment: an owner comment on a bot PR unanswered for 10 minutes wakes its worker, ready or held, once (2026-12-08, #2231)', () => {
  const say = {
    author: OWNER,
    at: '2026-11-29T11:00:00Z',
    body: 'Can we list every credential instead?',
  }
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const p = pr({ comments: [say] })
  const [a] = ownerPrComment.run(world({ boxes: [ready], repo: { prs: [p] } }))
  assert.ok(a?.kind === 'wakeBox')
  assert.match(a.line, /Can we list every credential instead\?/)
  const asking = box({ issue: '7', pr: '100', job: 'deliver', 'needs-input': '' })
  assert.equal(
    ownerPrComment.run(world({ boxes: [asking], repo: { prs: [p] } }))[0]?.kind,
    'wakeBox',
  )
  const wakes = new MemoryWakeLog([`owner-pr-comment:${p.repo}#100@${say.at}`])
  assert.deepEqual(ownerPrComment.run(world({ wakes, boxes: [ready], repo: { prs: [p] } })), [])
})

test("owner-pr-comment: the issue's sponsor commenting wakes the worker too; anyone else doesn't (2026-12-14)", () => {
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const closes = [{ number: 7, state: 'OPEN', labels: [], assignees: ['a-sponsor'] }]
  const say = (author: string) => ({
    author,
    at: '2026-11-29T11:00:00Z',
    body: 'please add the missing test',
  })
  const [a] = ownerPrComment.run(
    world({ boxes: [ready], repo: { prs: [pr({ closes, comments: [say('a-sponsor')] })] } }),
  )
  assert.ok(a?.kind === 'wakeBox')
  assert.match(a.line, /a-sponsor/)
  assert.deepEqual(
    ownerPrComment.run(
      world({ boxes: [ready], repo: { prs: [pr({ closes, comments: [say('someone-else')] })] } }),
    ),
    [],
  )
})

test('owner-pr-comment: answered by a bot comment or a new commit, too recent, or a merge-gate verdict: nothing', () => {
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const say = { author: OWNER, at: '2026-11-29T11:00:00Z', body: 'please change it' }
  for (const p of [
    pr({ comments: [say, { author: BOT, at: '2026-11-29T11:05:00Z', body: 'on it' }] }),
    pr({ comments: [say], headCommittedAt: '2026-11-29T11:30:00Z' }),
    pr({ comments: [{ ...say, at: '2026-11-29T11:55:00Z' }] }),
    pr({ comments: [{ ...say, body: '**Merge gate** at `1234567`: **not auto-merged**' }] }),
  ])
    assert.deepEqual(ownerPrComment.run(world({ boxes: [ready], repo: { prs: [p] } })), [])
})

test("owner-pr-comment: on a contributor's PR, an unanswered owner comment is a flag for the loop (2026-12-08, vm#263)", () => {
  const say = { author: OWNER, at: '2026-11-29T11:00:00Z', body: 'Can we take over this PR?' }
  const reviewer = box({ pr: '100', job: 'community', ready: '' })
  const [f] = ownerPrComment.run(
    world({ boxes: [reviewer], repo: { prs: [pr({ author: 'a-contributor', comments: [say] })] } }),
  )
  assert.ok(f?.kind === 'flag')
  assert.match(f.what, /community PR .*take over this PR/)
})

test('pr-review: a ready PR with no review of its head asks for a box; a Response asks again; in review or an impasse: never (owner, 2026-12-09)', () => {
  const ready = (over = {}) => {
    const p = pr({ headCommittedAt: '2026-11-29T10:00:00Z', ...over })
    p.comments = [processCheck(p), ...((over as { comments?: never[] }).comments ?? [])]
    return p
  }
  const [f] = prReview.run(world({ repo: { prs: [ready()] } }))
  assert.ok(f?.kind === 'launch')
  assert.deepEqual(f.argv?.slice(0, 5), ['pr-review', '--repo', 'example-org/app', '--pr', '100'])
  assert.equal(f.pr, 100)
  // A community PR is community-review's, never pr-review's (2026-12-16, #2537).
  assert.deepEqual(prReview.run(world({ repo: { prs: [ready({ labels: ['community'] })] } })), [])
  // Nor one a live community-review box holds, unlabelled (2026-12-16, vm#340).
  const held = world({ repo: { prs: [ready()] } })
  held.boxes.push(box({ job: 'community', repo: 'example-org/app', pr: '100' }))
  assert.deepEqual(prReview.run(held), [])
  const scored = {
    author: BOT,
    at: '2026-11-29T10:30:00Z',
    body: `**Merge score** at \`${HEAD.slice(0, 7)}\`: **80/100 · Merge after small fixes** (concern: tests)`,
  }
  assert.deepEqual(prReview.run(world({ repo: { prs: [ready({ comments: [scored] })] } })), [])
  const answer = {
    author: BOT,
    at: '2026-11-29T11:00:00Z',
    body: `**Response to merge score** at \`${HEAD.slice(0, 7)}\`\n\n- tests: answered`,
  }
  assert.equal(
    prReview.run(world({ repo: { prs: [ready({ comments: [scored, answer] })] } }))[0]?.kind,
    'launch',
  )
  const impasse = { ...answer, body: answer.body + '\nImpasse: out of scope' }
  assert.deepEqual(
    prReview.run(world({ repo: { prs: [ready({ comments: [scored, impasse] })] } })),
    [],
  )
  const reviewing = box(
    { job: 'pr-review', pr: '100' },
    { state: 'running', agent: 'working', createdAt: '2026-11-29T10:05:00Z' },
  )
  assert.deepEqual(prReview.run(world({ boxes: [reviewing], repo: { prs: [ready()] } })), [])
  assert.deepEqual(
    prReview.run(world({ repo: { prs: [ready({ labels: ['status/in-review'] })] } })),
    [],
  )
  assert.deepEqual(
    prReview.run(world({ repo: { prs: [pr()] } })),
    [],
    'no Process check: not ready',
  )
})

test('pr-review: retires a review box whose PR closed, and an older one once a newer is done', () => {
  const gone = box({ job: 'pr-review', pr: '999' }, { createdAt: '2026-11-29T08:00:00Z' })
  const old = box({ job: 'pr-review', pr: '100' }, { createdAt: '2026-11-29T08:00:00Z' })
  const newer = box({ job: 'pr-review', pr: '100' }, { createdAt: '2026-11-29T10:00:00Z' })
  const acts = prReview.run(world({ boxes: [gone, old, newer], repo: { prs: [pr()] } }))
  assert.deepEqual(
    acts
      .filter((a) => a.kind === 'retireBox')
      .map((a) => (a.kind === 'retireBox' ? a.box.id : ''))
      .sort(),
    [gone.id, old.id].sort(),
  )
  const working = { ...newer, state: 'running', agent: 'working' as const }
  assert.deepEqual(
    prReview
      .run(world({ boxes: [old, working], repo: { prs: [pr()] } }))
      .filter((a) => a.kind === 'retireBox'),
    [],
  )
})

test("pr-review: a follow-up review wakes the PR's review box instead of launching one (owner, 2026-12-15)", () => {
  const p = pr({ headCommittedAt: '2026-11-29T10:00:00Z' })
  const scored = {
    author: BOT,
    at: '2026-11-29T10:30:00Z',
    body: `**Merge score** at \`${HEAD.slice(0, 7)}\`: **80/100 · Merge after small fixes** (concern: tests)`,
  }
  const answer = {
    author: BOT,
    at: '2026-11-29T11:00:00Z',
    body: `**Response to merge score** at \`${HEAD.slice(0, 7)}\`\n\n- tests: fixed`,
  }
  p.comments = [processCheck(p), scored, answer]
  const done = box({ job: 'pr-review', pr: '100' }, { createdAt: '2026-11-29T10:05:00Z' })
  const [a, ...rest] = prReview.run(world({ boxes: [done], repo: { prs: [p] } }))
  assert.equal(rest.length, 0)
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.box.id, done.id)
  assert.equal(a.line, followUpLine('example-org/app', 100, HEAD))
  assert.match(a.once ?? '', /^pr-review:example-org\/app#100@\d+$/)
  // Once per due time.
  const wakes = new MemoryWakeLog([a.once!])
  assert.deepEqual(prReview.run(world({ wakes, boxes: [done], repo: { prs: [p] } })), [])
  // Still reviewing: nothing.
  const working = { ...done, state: 'running', agent: 'working' as const }
  assert.deepEqual(prReview.run(world({ boxes: [working], repo: { prs: [p] } })), [])
  // A box in error can't be woken: a new one is launched.
  const broken = { ...done, display: 'error' }
  assert.equal(prReview.run(world({ boxes: [broken], repo: { prs: [p] } }))[0]?.kind, 'launch')
  // Stopped factory: neither.
  const stopped = config((c) => (c.workers.stopped = true))
  assert.deepEqual(prReview.run(world({ config: stopped, boxes: [done], repo: { prs: [p] } })), [])
})

test('blocked-stale: at most BATCH a run, the oldest first', () => {
  const issues = Array.from({ length: 8 }, (_, i) =>
    issue({
      number: 10 + i,
      labels: ['status/blocked'],
      labelEvents: [
        { label: 'status/blocked', at: `2026-11-${String(10 + i).padStart(2, '0')}T00:00:00Z` },
      ],
    }),
  )
  const acts = blockedStale.run(world({ repo: { issues } }))
  assert.equal(acts.length, 5)
  assert.deepEqual(
    acts.map((a) => (a.kind === 'flag' ? a.subject : '')),
    ['app#10', 'app#11', 'app#12', 'app#13', 'app#14'],
  )
})

test('prWorker: a wakeable box on the overflow pool beats one down on a closed Default pool', () => {
  const closed = config((c) => (c.workers.localClosed = true))
  const down = box({ pr: '100', job: 'rebase' })
  const away = box({ issue: '7', pr: '100', job: 'deliver' }, { pool: 'overflow' })
  const [a] = processMissing.run(
    world({ config: closed, boxes: [down, away], repo: { prs: [pr({ comments: [missing()] })] } }),
  )
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.box.id, away.id)
})

test('an ADR PR needs no Process check; a PR with code that closes the same type/adr issue does (owner, 2026-12-11)', () => {
  const p = pr({
    headCommittedAt: '2026-11-29T09:00:00Z',
    files: ['docs/adr/0001-x.md', 'sandbox-agent/DESIGN.md'],
    changedFiles: 2,
    closes: [{ number: 7, state: 'OPEN', labels: ['type/adr'] }],
  })
  assert.deepEqual(processUnchecked.run(world({ repo: { prs: [p] } })), [])
  const code = { ...p, files: [...p.files, 'sandbox-agent/agent.go'], changedFiles: 3 }
  assert.equal(processUnchecked.run(world({ repo: { prs: [code] } }))[0]?.kind, 'flag')
})

test('an ADR PR that also notes itself in a REVIEW.md needs no Process check (2026-12-11, vm#321)', () => {
  const p = pr({
    headCommittedAt: '2026-11-29T09:00:00Z',
    files: ['docs/adr/0002-y.md', 'docs/adr/README.md', 'pkg/machine/docker/REVIEW.md'],
    changedFiles: 3,
  })
  assert.deepEqual(processUnchecked.run(world({ repo: { prs: [p] } })), [])
  const code = { ...p, files: [...p.files, 'pkg/machine/docker/url.go'], changedFiles: 4 }
  assert.equal(processUnchecked.run(world({ repo: { prs: [code] } }))[0]?.kind, 'flag')
})

test('score-low: a Merge score below 90 at the head wakes the worker once; 90+, an old head, or an answer: nothing (owner, 2026-12-09)', () => {
  const scored = (n: number, sha = HEAD) => ({
    author: BOT,
    at: '2026-11-29T10:00:00Z',
    body: `**Merge score** at \`${sha}\`: **${n}/100 · Needs changes** (concern: tests)`,
  })
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const [a] = scoreLow.run(
    world({ boxes: [ready], repo: { prs: [pr({ comments: [scored(73)] })] } }),
  )
  assert.ok(a?.kind === 'wakeBox')
  assert.match(a.line, /73\/100/)
  for (const p of [
    pr({ comments: [scored(90)] }),
    pr({ comments: [scored(40, 'abcdef0000000000000000000000000000000000')] }),
    pr({
      comments: [
        scored(40),
        {
          author: BOT,
          at: '2026-11-29T11:00:00Z',
          body: '**Response to merge score** at `1234567`\n\n- x: fixed',
        },
      ],
    }),
  ])
    assert.deepEqual(scoreLow.run(world({ boxes: [ready], repo: { prs: [p] } })), [])
  const wakes = new MemoryWakeLog([`score-low:${pr().repo}#100@${HEAD}`])
  assert.deepEqual(
    scoreLow.run(world({ wakes, boxes: [ready], repo: { prs: [pr({ comments: [scored(50)] })] } })),
    [],
  )
})

test("score-low: a Response that predates the head's score (it named the head it pushed) does not answer it (2026-12-15, #2501)", () => {
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const p = pr({
    comments: [
      {
        author: BOT,
        at: '2026-11-29T09:30:00Z',
        body: '**Response to merge score** at `abcdef0`\n\n- x: fixed in 1234567',
      },
      {
        author: BOT,
        at: '2026-11-29T10:00:00Z',
        body: `**Merge score** at \`${HEAD}\`: **79/100 · Merge after small fixes** (concern: correctness)`,
      },
    ],
  })
  const [a] = scoreLow.run(world({ boxes: [ready], repo: { prs: [p] } }))
  assert.ok(a?.kind === 'wakeBox')
})

test('prWorker never picks a pr-review or community-review box', () => {
  const reviewer = box({ pr: '100', job: 'pr-review', ready: '' })
  const worker = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const [a] = processMissing.run(
    world({ boxes: [reviewer, worker], repo: { prs: [pr({ comments: [missing()] })] } }),
  )
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.box.id, worker.id)
  const [f] = processMissing.run(
    world({ boxes: [reviewer], repo: { prs: [pr({ comments: [missing()] })] } }),
  )
  assert.equal(f?.kind, 'flag')
})

test("prWorker picks the PR's own worker over a finished rebase box (2026-12-09, #2080)", () => {
  const rebase = box({ pr: '100', job: 'rebase-pr', ready: '' })
  const worker = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const [a] = processMissing.run(
    world({ boxes: [rebase, worker], repo: { prs: [pr({ comments: [missing()] })] } }),
  )
  assert.ok(a?.kind === 'wakeBox')
  assert.equal(a.box.id, worker.id)
  // Alone, the rebase box is still the PR's box.
  const [b] = processMissing.run(
    world({ boxes: [rebase], repo: { prs: [pr({ comments: [missing()] })] } }),
  )
  assert.ok(b?.kind === 'wakeBox')
  assert.equal(b.box.id, rebase.id)
})

test("an old merge-score box's score counts for nothing: the PR gets a pr-review (owner, 2026-12-09)", () => {
  const p = pr({ headCommittedAt: '2026-11-29T10:00:00Z' })
  const old = {
    author: BOT,
    at: '2026-11-29T10:30:00Z',
    body: `**Merge score** at \`${HEAD.slice(0, 7)}\`: **95/100 · Merge as is** (concern: none)\n\nFine.\n\nAdvisory, from the merge-score box (owner, 2026-11-19). It merges nothing: the owner decides.`,
  }
  p.comments = [processCheck(p), old]
  assert.equal(prReview.run(world({ repo: { prs: [p] } }))[0]?.kind, 'launch')
  assert.equal(wantInReview(p, BOT).want, false)
})

test('ci-failed: a red PR whose worker is down on a closed Default pool is flagged for a fix-ci worker (2026-12-09, #1618)', () => {
  const closed = config((c) => (c.workers.localClosed = true))
  const b = box({ issue: '7', pr: '100', job: 'deliver', blocked: '', ready: '' })
  const [f] = ciFailed.run(
    world({ config: closed, boxes: [b], repo: { prs: [pr({ ci: 'FAILURE' })] } }),
  )
  assert.ok(f?.kind === 'flag')
  assert.match(f.what, /down on Default .*launch a fix-ci worker/)
})

test('pr-review: a review already queued (its once key recorded) is not queued again', () => {
  const p = pr({ headCommittedAt: '2026-11-29T10:00:00Z' })
  p.comments = [processCheck(p)]
  const [a] = prReview.run(world({ repo: { prs: [p] } }))
  assert.ok(a?.kind === 'launch' && a.once)
  const wakes = new MemoryWakeLog([a.once])
  assert.deepEqual(prReview.run(world({ wakes, repo: { prs: [p] } })), [])
})

test('ready-launch: a ready issue with no live box queues one `launch next`, at most BATCH a run, never while stopped', () => {
  const issues = Array.from({ length: 7 }, (_, i) =>
    issue({ number: 40 + i, labels: ['status/ready'], ...SPONSORED }),
  )
  const acts = readyLaunch.run(world({ repo: { issues } }))
  assert.equal(acts.length, 5)
  assert.ok(acts.every((a) => a.kind === 'launch' && a.argv?.[0] === 'next'))
  const held = box({ issue: '40', job: 'deliver' }, { state: 'running', display: 'running' })
  assert.equal(readyLaunch.run(world({ boxes: [held], repo: { issues: [issues[0]!] } })).length, 0)
  const stopped = config((c) => (c.workers.stopped = true))
  assert.deepEqual(readyLaunch.run(world({ config: stopped, repo: { issues } })), [])
})

test('ready-launch: a new issue with no status label queues its triage; a tracking or labelled one does not (2026-12-09, #2287)', () => {
  const fresh = issue({ number: 2287, labels: ['type/bug'] })
  const tracking = issue({ number: 2290, labels: ['tracking'] })
  const blocked = issue({ number: 2291, labels: ['status/blocked'] })
  const acts = readyLaunch.run(world({ repo: { issues: [fresh, tracking, blocked] } }))
  assert.equal(acts.length, 1)
  const [a] = acts
  assert.ok(a?.kind === 'launch')
  assert.deepEqual(a.argv?.slice(-2), ['--issue', '2287'])
  // Its triage's key doesn't hold its delivery once it's ready (vm#294).
  assert.ok(a.once?.startsWith('triage:'))
  const wakes = new MemoryWakeLog([a.once!])
  const readied = { ...fresh, labels: ['status/ready'], ...SPONSORED }
  assert.equal(readyLaunch.run(world({ wakes, repo: { issues: [readied] } })).length, 1)
})

test('ready-launch: a Flaky: report with no labels goes to triage, not ready (owner, 2026-12-11)', () => {
  const flake = issue({ number: 2297, title: 'Flaky: TestX on Windows', labels: [] })
  const [a, ...rest] = readyLaunch.run(world({ repo: { issues: [flake] } }))
  assert.deepEqual(rest, [])
  assert.ok(a?.kind === 'launch' && a.once?.startsWith('triage:'))
})
