import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import {
  ISSUE_SIZES,
  PR_SIZES,
  pageSize,
  FetchGitHub,
  lookupsFor,
  parseVerdicts,
  repoQuery,
  verdictCandidates,
} from '../src/github.ts'
import { APP, BOT, OWNER, box, fixtureRepo, readFixture } from './helpers.ts'

test('a repository read parses PRs, issues, lookups and the waiting search', () => {
  const r = fixtureRepo(APP, 'graphql-app.json')
  assert.equal(r.noCI, false)
  assert.equal(r.baseHead.slice(0, 8), 'basehead')
  assert.deepEqual(
    r.prs.map((p) => [p.number, p.isDraft, p.ci, p.mergeable]),
    [
      [20, true, 'SUCCESS', 'MERGEABLE'],
      [30, false, 'SUCCESS', 'MERGEABLE'],
      [31, false, 'SUCCESS', 'CONFLICTING'],
    ],
  )
  assert.deepEqual(r.prs[0]?.closes, [
    {
      number: 10,
      state: 'OPEN',
      labels: ['status/in-progress'],
      repo: APP,
      milestone: { number: 4, title: 'v1.1' },
    },
  ])
  assert.deepEqual(r.prs[0]?.milestone, { number: 3, title: 'v1.0' })
  assert.equal(r.prs[1]?.milestone, null)
  assert.equal(r.issues.length, 9)
  assert.ok(r.labels.includes('status/ready'))
  assert.deepEqual(r.lookups.get(11), { kind: 'issue', number: 11, state: 'OPEN' })
  assert.equal(r.lookups.get(21)?.state, 'MERGED')
  assert.equal(r.waiting[0]?.labelEvents[0]?.label, 'status/waiting-external')
})

test('a default branch with no checks makes its PRs green (release-validation)', () => {
  const r = fixtureRepo('example-org/tools', 'graphql-tools.json')
  assert.equal(r.noCI, true)
})

test('lookups are the numbers box tags point at, in that repository', () => {
  const boxes = [
    box({ issue: '5', pr: '7' }),
    box({ issue: '5' }),
    box({ repo: 'x/y', issue: '9' }),
  ]
  assert.deepEqual(lookupsFor(APP, boxes), [5, 7])
  assert.match(repoQuery([5, 7]), /n5: issueOrPullRequest\(number:5\)/)
})

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

function stubFetch(status: number, body: unknown, seen: { url: string; init: RequestInit }[] = []) {
  globalThis.fetch = ((url: string, init: RequestInit) => {
    seen.push({ url, init })
    return Promise.resolve(new Response(JSON.stringify(body), { status }))
  }) as typeof fetch
  return seen
}

test('GraphQL errors fail the read, except NOT_FOUND for one alias', async () => {
  stubFetch(200, { data: { repository: null }, errors: [{ type: 'FORBIDDEN', message: 'no' }] })
  await assert.rejects(new FetchGitHub('t').graphql('q', {}), /GraphQL: no/)
  stubFetch(200, { data: { ok: 1 }, errors: [{ type: 'NOT_FOUND', message: 'n9' }] })
  assert.deepEqual(await new FetchGitHub('t').graphql('q', {}), { ok: 1 })
})

test('writes are REST calls, never GraphQL mutations', async () => {
  const seen = stubFetch(200, {})
  const gh = new FetchGitHub('t')
  await gh.addLabels(APP, 3, ['status/in-review'])
  await gh.removeLabel(APP, 3, 'status/in-review')
  await gh.comment(APP, 3, 'hi')
  await gh.closeIssue(APP, 3, 'completed')
  assert.deepEqual(
    seen.map((s) => `${s.init.method} ${s.url.replace('https://api.github.com', '')}`),
    [
      `POST /repos/${APP}/issues/3/labels`,
      `DELETE /repos/${APP}/issues/3/labels/status%2Fin-review`,
      `POST /repos/${APP}/issues/3/comments`,
      `PATCH /repos/${APP}/issues/3`,
    ],
  )
})

test('a failed write says why', async () => {
  stubFetch(403, { message: 'Resource not accessible' })
  await assert.rejects(new FetchGitHub('t').comment(APP, 3, 'x'), /403 .*Resource not accessible/)
})

test('no token fails at once', () => {
  assert.throws(() => new FetchGitHub(''), /GH_TOKEN is empty/)
})

test('verdicts are read only for issues that need them, in a second query', async () => {
  const seen: string[] = []
  const answers = [
    { data: { repository: { issues: { totalCount: 3 }, pullRequests: { totalCount: 1 } } } }, // the counts that size the read
    JSON.parse(readFixture('graphql-app.json')),
    JSON.parse(readFixture('graphql-verdicts.json')),
    { data: { repository: {} } }, // the blocked issues' comments (blocker-done)
  ]
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    seen.push(JSON.parse(String(init.body)).query as string)
    return Promise.resolve(new Response(JSON.stringify(answers.shift()), { status: 200 }))
  }) as typeof fetch
  const r = await new FetchGitHub('t').readRepo(APP, [], { issues: [], authors: [OWNER, BOT] })
  // #42: no status, the bot commented. #43: the reporter's comment came after
  // the bot's, which is older than its last status label: not read. The
  // fixture's blocked issues get a third read, for their blockers.
  assert.equal(seen.length, 4)
  assert.match(seen[2] ?? '', /v42: issue\(number:42\)/)
  assert.doesNotMatch(seen[2] ?? '', /v43:/)
  const i = r.issues.find((x) => x.number === 42)
  assert.equal(i?.verdict?.editedAt, '2026-11-29T10:30:00Z')
  assert.match(i?.verdict?.body ?? '', /^\*\*Triage:\*\*/)
  // #10 is in progress with no type: a triage whose box is gone is still read.
  assert.deepEqual(
    verdictCandidates(r.issues, { issues: [12], authors: [OWNER, BOT] }),
    [10, 12, 42],
  )
})

test('no verdict scope: one query', async () => {
  const seen = stubFetch(200, JSON.parse(readFixture('graphql-app.json')))
  await new FetchGitHub('t').readRepo(APP, [])
  // The counts, one query, and one more for the fixture's blocked issues (blocker-done).
  assert.equal(seen.length, 3)
})

test('parseVerdicts takes the last **Triage comment', () => {
  const v = parseVerdicts(JSON.parse(readFixture('graphql-verdicts.json')).data)
  assert.deepEqual([...v.keys()], [42])
})

test('open PRs are read a page at a time until the last page', async () => {
  const pr = (n: number) => ({ number: n, author: { login: BOT }, commits: { nodes: [] } })
  const conn = (ns: number[], next: string | null) => ({
    pageInfo: { hasNextPage: next !== null, endCursor: next },
    nodes: ns.map(pr),
  })
  const bodies: string[] = []
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { query: string; variables: { after?: string } }
    bodies.push(body.query)
    const data = body.query.includes('waiting:')
      ? {
          repository: {
            labels: { nodes: [] },
            defaultBranchRef: null,
            issues: { nodes: [] },
            pullRequests: conn([1, 2], 'c1'),
          },
          waiting: { nodes: [] },
        }
      : {
          repository: {
            pullRequests: body.variables.after === 'c1' ? conn([3, 4], 'c2') : conn([5], null),
          },
        }
    return Promise.resolve(new Response(JSON.stringify({ data }), { status: 200 }))
  }) as typeof fetch
  const r = await new FetchGitHub('t').readRepo(APP, [])
  assert.deepEqual(
    r.prs.map((p) => p.number),
    [1, 2, 3, 4, 5],
  )
  assert.deepEqual(r.truncated, [])
  assert.equal(bodies.length, 4) // the counts first
  assert.ok(
    bodies.every((q) => !q.includes('first:100){pageInfo{hasNextPage endCursor} nodes{\n  number')),
  )
})

test('an untyped issue in progress with a newer bot comment is a verdict candidate', () => {
  const issue = (number: number, labels: string[]) =>
    ({
      number,
      labels,
      labelEvents: [
        { at: '2026-12-12T10:00:00Z', label: labels.find((l) => l.startsWith('status/')) ?? '' },
      ],
      comments: [{ at: '2026-12-12T11:00:00Z', author: BOT }],
    }) as unknown as Parameters<typeof verdictCandidates>[0][number]
  const got = verdictCandidates(
    [
      issue(1, ['status/in-progress']), // a triage box's issue, box gone: read
      issue(2, ['status/in-progress', 'type/bug']), // being delivered: not read
      issue(3, ['status/triaged']), // past triage: not read
    ],
    { issues: [], authors: [OWNER, BOT] },
  )
  assert.deepEqual(got, [1])
})

test('a read is sized to the open counts: GraphQL charges by the page asked for', () => {
  assert.equal(pageSize(3, ISSUE_SIZES), 10)
  assert.equal(pageSize(26, ISSUE_SIZES), 50)
  assert.equal(pageSize(400, ISSUE_SIZES), 100)
  assert.equal(pageSize(0, PR_SIZES), 5)
  assert.equal(pageSize(12, PR_SIZES), 20)
  assert.match(repoQuery([], undefined, { issues: 10, prs: 5 }), /issues\(states:OPEN,first:10\)/)
  assert.match(
    repoQuery([], undefined, { issues: 10, prs: 5 }),
    /pullRequests\(states:OPEN,first:5\)/,
  )
})
