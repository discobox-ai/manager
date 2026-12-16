// The bot's move to a new account (owner, 2026-12-16): manager.yaml
// github.forkOwner is the bot now, and github.formerBots are accounts that
// were. What a former bot wrote still counts as the bot's, and its PRs are
// bot PRs, until its open PRs have merged and it is dropped from the list.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Config } from '../src/config.ts'
import { botLogin, botLogins, isBotLogin, parseConfig } from '../src/config.ts'
import { launchArgs, planLaunch } from '../src/launch.ts'
import { ownerAnswer } from '../src/rules/owner-answer.ts'
import { ownerPrComment } from '../src/rules/owner-pr-comment.ts'
import { prInReview, wantInReview } from '../src/rules/pr-in-review.ts'
import { processMissing } from '../src/rules/process-missing.ts'
import { processUnchecked } from '../src/rules/process-unchecked.ts'
import { scoreLow } from '../src/rules/score-low.ts'
import { sponsorOf } from '../src/sponsor.ts'
import { ownersAndBot } from '../src/triage.ts'
import { isBot } from '../src/world.ts'
import {
  APP,
  BOT,
  OWNER,
  box,
  config,
  facts,
  issue,
  pr,
  processCheck,
  readFixture,
  review,
  world,
} from './helpers.ts'

// The old login is the fixtures' BOT, so every helper's default author is it.
const OLD = BOT
const NEW = 'the-new-bot'
const moved = (): Config =>
  config((c) => {
    c.github.forkOwner = NEW
    c.github.formerBots = [OLD]
  })
const HEAD = '1234567890abcdef1234567890abcdef12345678'

test('config: formerBots is optional, read beside forkOwner; botLogins is the bot first', () => {
  assert.deepEqual(config().github.formerBots, [])
  assert.deepEqual(botLogins(config()), [BOT])
  const c = parseConfig(
    readFixture('manager.yaml').replace(
      /^ {2}forkOwner: the-bot$/m,
      `  forkOwner: ${NEW}\n  formerBots:\n    - ${OLD}`,
    ),
  )
  assert.deepEqual(c.github, { forkOwner: NEW, formerBots: [OLD] })
  assert.equal(botLogin(c), NEW)
  assert.deepEqual(botLogins(c), [NEW, OLD])
  assert.ok(isBotLogin(c, NEW) && isBotLogin(c, OLD) && !isBotLogin(c, OWNER))
  assert.throws(() =>
    parseConfig(
      readFixture('manager.yaml').replace(/^ {2}forkOwner: the-bot$/m, '$&\n  formerBots: 3'),
    ),
  )
})

test('a PR authored by the old login is a bot PR; without formerBots it is not', () => {
  const w = world({ config: moved() })
  assert.ok(isBot(w, OLD) && isBot(w, NEW) && !isBot(w, 'a-contributor'))
  assert.ok(!isBot(world({ config: config((c) => (c.github.forkOwner = NEW)) }), OLD))
  // process-unchecked reads only bot PRs: the old login's ready PR is one.
  const p = pr({ author: OLD })
  assert.equal(
    processUnchecked.run(world({ config: moved(), repo: { prs: [p] } }))[0]?.kind,
    'flag',
  )
  const only = config((c) => (c.github.forkOwner = NEW))
  assert.deepEqual(processUnchecked.run(world({ config: only, repo: { prs: [p] } })), [])
})

test('a Merge score and a Process check by the old login still count: the PR goes in review', () => {
  const p = pr({ number: 1, author: OLD })
  p.comments = [processCheck(p, OLD), review(p, 95, OLD)]
  const bots = botLogins(moved())
  assert.equal(wantInReview(p, bots).want, true)
  // Mixed: the old login's Process check, the new login's Merge score.
  const mixed = { ...p, comments: [processCheck(p, OLD), review(p, 95, NEW)] }
  assert.equal(wantInReview(mixed, bots).want, true)
  const labels = (c: Config, q = p) =>
    prInReview.run(world({ config: c, repo: { prs: [q] } })).map((a) => a.kind)
  assert.deepEqual(labels(moved()), ['label'])
  assert.deepEqual(labels(moved(), mixed), ['label'])
  // Once the old login is dropped, what it wrote is anyone's.
  assert.deepEqual(labels(config((c) => (c.github.forkOwner = NEW))), [])
  assert.equal(wantInReview(p, NEW).want, false)
})

test('the old login’s Process check: missing and low Merge score still wake the worker', () => {
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const missing = {
    author: OLD,
    at: '2026-11-29T09:00:00Z',
    body: `**Process check: missing** at \`${HEAD.slice(0, 7)}\`\n\n- Verify: PARTIAL`,
  }
  const run = (c: Config, comments: ReturnType<typeof pr>['comments']) =>
    world({ config: c, boxes: [ready], repo: { prs: [pr({ author: OLD, comments })] } })
  assert.equal(processMissing.run(run(moved(), [missing]))[0]?.kind, 'wakeBox')
  const low = {
    author: OLD,
    at: '2026-11-29T10:00:00Z',
    body: `**Merge score** at \`${HEAD}\`: **60/100 · Needs changes** (concern: tests)`,
  }
  assert.equal(scoreLow.run(run(moved(), [low]))[0]?.kind, 'wakeBox')
  // The worker's Response, by the new login, answers the old login's score.
  const response = {
    author: NEW,
    at: '2026-11-29T11:00:00Z',
    body: `**Response to merge score** at \`${HEAD.slice(0, 7)}\`\n\n- x: fixed`,
  }
  assert.deepEqual(scoreLow.run(run(moved(), [low, response])), [])
})

test('owner-pr-comment: a reply by either login answers the owner', () => {
  const ready = box({ issue: '7', pr: '100', job: 'deliver', ready: '' })
  const say = { author: OWNER, at: '2026-11-29T11:00:00Z', body: 'please change it' }
  for (const who of [OLD, NEW]) {
    const p = pr({
      author: OLD,
      comments: [say, { author: who, at: '2026-11-29T11:05:00Z', body: 'on it' }],
    })
    assert.deepEqual(
      ownerPrComment.run(world({ config: moved(), boxes: [ready], repo: { prs: [p] } })),
      [],
    )
  }
  const open = pr({ author: OLD, comments: [say] })
  assert.equal(
    ownerPrComment.run(world({ config: moved(), boxes: [ready], repo: { prs: [open] } }))[0]?.kind,
    'wakeBox',
  )
})

test("owner-answer: the old login's last comment is the bot's last comment", () => {
  const i = (bot: string) =>
    issue({
      number: 9,
      labels: ['status/needs-decision'],
      labelEvents: [{ label: 'status/needs-decision', at: '2026-11-20T00:00:00Z' }],
      comments: [
        { author: OWNER, at: '2026-12-01T00:00:00Z' },
        { author: bot, at: '2026-12-02T00:00:00Z' },
      ],
    })
  for (const bot of [OLD, NEW])
    assert.deepEqual(ownerAnswer.run(world({ config: moved(), repo: { issues: [i(bot)] } })), [])
  // Without formerBots, the old login is someone else: the owner's answer stands.
  const c = config((c) => (c.github.forkOwner = NEW))
  assert.equal(ownerAnswer.run(world({ config: c, repo: { issues: [i(OLD)] } }))[0]?.kind, 'flag')
})

test('triage and sponsors: neither login is an outside reporter or a sponsor', () => {
  assert.deepEqual(ownersAndBot([OWNER], botLogins(moved())), [OWNER, NEW, OLD])
  const byOld = {
    labels: ['status/ready'],
    assignees: [OLD],
    labelEvents: [{ label: 'status/ready', at: '2026-11-20T00:00:00Z', by: OLD }],
  }
  assert.equal(sponsorOf(byOld, botLogins(moved())), undefined)
  assert.equal(sponsorOf(byOld, NEW), OLD)
})

test('launch: a pushing role gets the new fork, and the old one as oldForkOwner while it lasts', () => {
  const deliver = launchArgs({ skill: 'deliver-issue', repo: APP, issue: 5 })
  const { plan } = planLaunch(deliver, facts({}, moved()))
  assert.equal(plan.fork, NEW)
  assert.equal(plan.tags.fork, NEW)
  assert.ok(
    plan.runArgs.includes(
      `github-bot:GH_TOKEN,policy=roles/github-deliver.json,owner=example-org,repo=app,forkOwner=${NEW},oldForkOwner=${OLD}`,
    ),
  )
  const triage = planLaunch(
    launchArgs({ skill: 'triage-issue', repo: APP, issue: 5 }),
    facts({}, moved()),
  ).plan
  assert.ok(!triage.runArgs.join(' ').includes('ForkOwner'))
})
