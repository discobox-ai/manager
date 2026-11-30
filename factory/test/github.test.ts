import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FetchGitHub, lookupsFor, repoQuery } from '../src/github.ts'
import { APP, box, fixtureRepo } from './helpers.ts'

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
    { number: 10, state: 'OPEN', labels: ['status/in-progress'] },
  ])
  assert.equal(r.issues.length, 7)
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
