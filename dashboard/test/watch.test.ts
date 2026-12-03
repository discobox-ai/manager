import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  fingerprint,
  Watcher,
  type Hooks,
  type Known,
  type OpenPr,
  type Transport,
} from '../app/watch.ts'

// A fake GitHub: each probe path has a current ETag; open PRs and the search's
// results are whatever the test sets.
function fake() {
  const etags = new Map<string, string>()
  const calls = { probes: 0, charged: 0, graphql: [] as string[] }
  let open: OpenPr[] = []
  let updated: { __typename: string; number: number; updatedAt?: string }[] = []
  const transport: Transport = {
    async probe(path, etag) {
      calls.probes++
      const kind = path.includes('/issues?') ? 'issues' : 'runs'
      const now = etags.get(kind) ?? `${kind}-0`
      if (etag === now) return { status: 304, etag: now, remaining: 4000, reset: 0 }
      calls.charged++
      return { status: 200, etag: now, remaining: 4000, reset: 0 }
    },
    async graphql(query, vars) {
      if (query.includes('pullRequests')) {
        calls.graphql.push('open')
        return {
          repository: {
            pullRequests: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: open.map((p) => ({
                number: p.number,
                headRefOid: p.head,
                updatedAt: p.updatedAt,
                mergeable: p.mergeable,
                commits: {
                  nodes: [{ commit: { statusCheckRollup: p.checks ? { state: p.checks } : null } }],
                },
              })),
            },
          },
        }
      }
      calls.graphql.push(`search ${vars.q}`)
      return { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: updated } }
    },
  }
  return {
    transport,
    calls,
    bump: (kind: 'issues' | 'runs') => etags.set(kind, `${kind}-${Math.random()}`),
    setOpen: (prs: OpenPr[]) => (open = prs),
    setUpdated: (items: typeof updated) => (updated = items),
  }
}

function hooks(known: Record<number, Known> = {}, links: Record<number, number[]> = {}) {
  const collected: string[] = []
  let issueRefreshes = 0
  const h: Hooks = {
    known: (_repo, n) => known[n] ?? null,
    knownOpen: () =>
      Object.entries(known)
        .filter(([, k]) => k.open)
        .map(([n]) => Number(n)),
    linking: (_repo, issue) => links[issue] ?? [],
    collect: (_repo, n, why) => collected.push(`${n} ${why}`),
    issuesChanged: () => issueRefreshes++,
  }
  return { h, collected, refreshes: () => issueRefreshes }
}

const pr = (number: number, over: Partial<OpenPr> = {}): OpenPr => ({
  number,
  head: 'h1',
  updatedAt: '2026-12-01T00:00:00Z',
  mergeable: 'MERGEABLE',
  checks: 'SUCCESS',
  ...over,
})

describe('Watcher', () => {
  it('collects on the first pass only what is new or newer than the last collect', async () => {
    const gh = fake()
    gh.setOpen([pr(1), pr(2, { head: 'h2' }), pr(3, { updatedAt: '2026-12-02T00:00:00Z' }), pr(4)])
    const { h, collected } = hooks({
      2: { headSha: 'old', updatedAt: '2026-12-01T00:00:00Z', open: true },
      3: { headSha: 'h1', updatedAt: '2026-12-01T00:00:00Z', open: true },
      4: { headSha: 'h1', updatedAt: '2026-12-01T00:00:00Z', open: true },
      9: { headSha: 'x', updatedAt: '2026-12-01T00:00:00Z', open: true },
    })
    await new Watcher(['o/r'], h, gh.transport).pass()
    assert.deepEqual(collected.sort(), ['1 new', '2 pushed', '3 updated', '9 left the open list'])
  })

  it('costs nothing while both probes say 304', async () => {
    const gh = fake()
    gh.setOpen([pr(1)])
    const { h } = hooks()
    const w = new Watcher(['o/r'], h, gh.transport)
    await w.pass()
    const charged = gh.calls.charged
    const queries = gh.calls.graphql.length
    await w.pass()
    await w.pass()
    assert.equal(gh.calls.charged, charged)
    assert.equal(gh.calls.graphql.length, queries)
  })

  it('collects only the PR whose checks moved when a run changes', async () => {
    const gh = fake()
    gh.setOpen([pr(1), pr(2, { checks: 'PENDING' })])
    const { h, collected } = hooks({
      1: { headSha: 'h1', updatedAt: '2026-12-01T00:00:00Z', open: true },
      2: { headSha: 'h1', updatedAt: '2026-12-01T00:00:00Z', open: true },
    })
    const w = new Watcher(['o/r'], h, gh.transport)
    await w.pass()
    gh.setOpen([pr(1), pr(2, { checks: 'SUCCESS' })])
    gh.bump('runs')
    await w.pass()
    assert.deepEqual(collected, ['2 changed'])
  })

  it('re-collects the PRs that link an issue when the issue changes', async () => {
    const gh = fake()
    gh.setOpen([pr(1)])
    const { h, collected, refreshes } = hooks(
      { 1: { headSha: 'h1', updatedAt: '2026-12-01T00:00:00Z', open: true } },
      { 7: [1] },
    )
    const w = new Watcher(['o/r'], h, gh.transport)
    await w.pass()
    gh.setUpdated([{ __typename: 'Issue', number: 7, updatedAt: new Date().toISOString() }])
    gh.bump('issues')
    await w.pass()
    assert.deepEqual(collected, ['1 issue #7 changed'])
    assert.equal(refreshes(), 2)
    // The search's overlap returns the same update again: not acted on twice.
    gh.bump('issues')
    await w.pass()
    assert.deepEqual(collected, ['1 issue #7 changed'])
    assert.match(gh.calls.graphql.at(-2)!, /^search repo:o\/r updated:>=\S+ sort:updated-asc$/)
  })

  it('sees the change again when a pass fails before its work is done', async () => {
    const gh = fake()
    gh.setOpen([pr(1)])
    const { h } = hooks()
    const w = new Watcher(['o/r'], h, gh.transport)
    await w.pass()
    gh.bump('runs')
    const graphql = gh.transport.graphql
    gh.transport.graphql = async () => {
      throw new Error('boom')
    }
    await w.pass()
    gh.transport.graphql = graphql
    const before = gh.calls.graphql.length
    await w.pass()
    assert.equal(gh.calls.graphql.length, before + 1)
  })

  it('stops short of the rate limit until it resets', async () => {
    const gh = fake()
    let now = 1_000_000
    gh.transport.probe = async () => ({ status: 200, etag: 'e', remaining: 10, reset: 2_000 })
    gh.setOpen([])
    const { h } = hooks()
    const w = new Watcher(['o/a', 'o/b'], h, gh.transport, () => now)
    const opens = () => gh.calls.graphql.filter((q) => q === 'open').length
    await w.pass()
    assert.equal(opens(), 1) // o/a's pass ran; o/b waits for the reset
    now = 2_000_001
    await w.pass()
    assert.equal(opens(), 3)
  })
})

describe('fingerprint', () => {
  it('keeps the last known mergeability while GitHub says UNKNOWN', () => {
    const before = fingerprint(pr(1, { mergeable: 'CONFLICTING' }))
    assert.equal(fingerprint(pr(1, { mergeable: 'UNKNOWN' }), before), before)
  })
})
