// Watches the repositories in manager.yaml for the dashboard, the way the
// image's github-repo monitor does, but in this process: the manager's own
// `discobox-monitor pop --follow` takes every instance's events, so the
// dashboard can't have instances of its own (owner, 2026-12-03).
//
// Per repository, each pass:
// - Two conditional probes, each sent with the last answer's ETag. A 304
//   costs no rate limit, so a quiet repository costs nothing.
//   - `issues?sort=updated&per_page=1` changes when any issue or PR does
//     (a push, a label, a comment, a review, ready for review).
//   - `actions/runs?per_page=100` changes when a recent run moves on: a check
//     finishing updates no PR, and a push to the base moves mergeability.
// - Only when one changed, GraphQL:
//   - the open PRs, one query a page: head, updatedAt, mergeable and the
//     checks rollup, compared with what was seen last time. A PR whose
//     fingerprint moved is collected.
//   - when the issues probe changed, the issues and PRs updated since the
//     last pass (a search, with an overlap for the index's lag): an issue
//     re-collects the PRs that link it, and a PR no longer open is collected
//     once more to record how it ended.
// A probe's new ETag is kept only once its work is done, so a pass cut short
// sees the change again.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export interface OpenPr {
  number: number
  head: string
  updatedAt: string
  mergeable: string // MERGEABLE, CONFLICTING or UNKNOWN (GitHub works it out lazily)
  checks: string | null // the head's statusCheckRollup state
}

// What a pass compares. UNKNOWN mergeability is never a change: it is
// GitHub not having looked yet, so the last known value stands.
export function fingerprint(p: OpenPr, previous?: string): string {
  const mergeable = p.mergeable === 'UNKNOWN' ? (previous?.split('|')[2] ?? 'UNKNOWN') : p.mergeable
  return [p.head, p.updatedAt, mergeable, p.checks ?? ''].join('|')
}

// What the rest of the dashboard knows about a PR, for the first pass: a PR
// seen for the first time is collected when it is new to the dashboard, or
// GitHub has it newer than the last collect.
export interface Known {
  headSha: string
  updatedAt?: string
  open: boolean
}

export interface Hooks {
  known: (repo: string, n: number) => Known | null
  // The open PRs the dashboard shows for repo, to find the ones that closed.
  knownOpen: (repo: string) => number[]
  // Issues linked from PRs: the PRs to collect again when issue n changes.
  linking: (repo: string, issue: number) => number[]
  collect: (repo: string, n: number, why: string) => void
  issuesChanged: () => void
}

// Probes and GraphQL, injectable for the tests.
export interface Transport {
  probe: (
    path: string,
    etag: string | undefined,
  ) => Promise<{
    status: number
    etag: string | null
    remaining: number | null
    reset: number | null
  }>
  graphql: (query: string, vars: Record<string, string | number | null>) => Promise<any>
}

interface RepoState {
  etags: { issues?: string; runs?: string }
  // When the last completed activity search began; null before the first.
  lastPass: string | null
  seen: Map<number, string> // open PR → fingerprint
  // Issues already acted on, at the update acted on: the search's overlap
  // returns them again, and the same update is never acted on twice.
  acted: Map<number, string>
}

const OPEN_PRS = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { number headRefOid updatedAt mergeable commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }
    }
  }
}`

const UPDATED = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { __typename ... on Issue { number updatedAt } ... on PullRequest { number updatedAt } }
  }
}`

// The search index lags behind the probe: reach back this far past the last
// pass so a change the index was late for is still found.
const OVERLAP_MS = 5 * 60_000
// Leave the agent's own gh, and every other box on the bot's token, their
// share: below this many REST calls left, wait for the reset.
const RESERVE = 500

export class Watcher {
  private state = new Map<string, RepoState>()
  private notBefore = 0
  // Probes sent, for the log: almost all of them 304s.
  probes = 0

  constructor(
    private repos: string[],
    private hooks: Hooks,
    private transport: Transport,
    private now: () => number = Date.now,
  ) {}

  // One pass over every repository, one at a time.
  async pass(): Promise<void> {
    for (const repo of this.repos) {
      if (this.now() < this.notBefore) return
      try {
        await this.passRepo(repo)
      } catch (e) {
        console.error(`[watch] ${repo}:`, (e as Error).message.split('\n')[0])
      }
    }
  }

  private async passRepo(repo: string) {
    let st = this.state.get(repo)
    if (!st)
      this.state.set(repo, (st = { etags: {}, lastPass: null, seen: new Map(), acted: new Map() }))
    const issues = await this.probe(
      `repos/${repo}/issues?state=all&sort=updated&direction=desc&per_page=1`,
      st.etags.issues,
    )
    const runs = await this.probe(`repos/${repo}/actions/runs?per_page=100`, st.etags.runs)
    this.probes += 2
    if (!issues.changed && !runs.changed) return
    console.log(
      `[watch] ${repo}: ${[issues.changed && 'issues', runs.changed && 'runs'].filter(Boolean).join(' and ')} changed`,
    )

    const began = new Date(this.now()).toISOString()
    if (issues.changed && st.lastPass) await this.updatedSince(repo, st.lastPass, st)
    await this.openPrs(repo, st)
    if (issues.changed) {
      const keep = new Date(this.now() - 2 * OVERLAP_MS).toISOString()
      for (const [n, at] of st.acted) if (at < keep) st.acted.delete(n)
      st.lastPass = began
      if (issues.etag) st.etags.issues = issues.etag
      this.hooks.issuesChanged()
    }
    if (runs.changed && runs.etag) st.etags.runs = runs.etag
  }

  private async probe(path: string, etag: string | undefined) {
    const r = await this.transport.probe(path, etag)
    if (r.remaining != null && r.remaining < RESERVE && r.reset) {
      this.notBefore = r.reset * 1000
      console.error(
        `[watch] ${r.remaining} REST calls left: waiting until ${new Date(this.notBefore).toISOString()}`,
      )
    }
    if (r.status === 304) return { changed: false, etag: null }
    if (r.status !== 200) throw new Error(`GET ${path}: ${r.status}`)
    return { changed: true, etag: r.etag }
  }

  private async openPrs(repo: string, st: RepoState) {
    const [owner, name] = repo.split('/')
    const open: OpenPr[] = []
    let after: string | null = null
    do {
      const d = await this.transport.graphql(OPEN_PRS, { owner: owner!, name: name!, after })
      const page = d.repository.pullRequests
      for (const n of page.nodes)
        open.push({
          number: n.number,
          head: n.headRefOid,
          updatedAt: n.updatedAt,
          mergeable: n.mergeable,
          checks: n.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
        })
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
    } while (after)

    const now = new Map<number, string>()
    for (const p of open) {
      const before = st.seen.get(p.number)
      const fp = fingerprint(p, before)
      now.set(p.number, fp)
      if (before === undefined) {
        const k = this.hooks.known(repo, p.number)
        if (!k) this.hooks.collect(repo, p.number, 'new')
        else if (k.headSha !== p.head) this.hooks.collect(repo, p.number, 'pushed')
        else if (!k.updatedAt || p.updatedAt > k.updatedAt)
          this.hooks.collect(repo, p.number, 'updated')
      } else if (before !== fp) {
        this.hooks.collect(repo, p.number, before.split('|')[0] !== p.head ? 'pushed' : 'changed')
      }
    }
    // Shown as open, but no longer: merged or closed. Collected once more.
    for (const n of new Set([...st.seen.keys(), ...this.hooks.knownOpen(repo)]))
      if (!now.has(n)) this.hooks.collect(repo, n, 'left the open list')
    st.seen = now
  }

  private async updatedSince(repo: string, since: string, st: RepoState) {
    const from = new Date(new Date(since).getTime() - OVERLAP_MS)
      .toISOString()
      .replace(/\.\d+Z$/, 'Z')
    let after: string | null = null
    do {
      const d = await this.transport.graphql(UPDATED, {
        q: `repo:${repo} updated:>=${from} sort:updated-asc`,
        after,
      })
      for (const n of d.search.nodes) {
        if (n.__typename !== 'Issue' || st.acted.get(n.number) === n.updatedAt) continue
        st.acted.set(n.number, n.updatedAt)
        for (const pr of this.hooks.linking(repo, n.number))
          this.hooks.collect(repo, pr, `issue #${n.number} changed`)
      }
      after = d.search.pageInfo.hasNextPage ? d.search.pageInfo.endCursor : null
    } while (after)
  }
}

// The transport the server uses: probes over fetch (GH_TOKEN, through the
// box's proxy, NODE_USE_ENV_PROXY), GraphQL through gh.
export const ghTransport: Transport = {
  async probe(path, etag) {
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env.GH_TOKEN ?? ''}`,
      'x-github-api-version': '2022-11-28',
    }
    if (etag) headers['if-none-match'] = etag
    const res = await fetch(`https://api.github.com/${path}`, { headers })
    await res.arrayBuffer() // the body is not needed, only whether it changed
    const num = (h: string) => (res.headers.get(h) == null ? null : Number(res.headers.get(h)))
    return {
      status: res.status,
      etag: res.headers.get('etag'),
      remaining: num('x-ratelimit-remaining'),
      reset: num('x-ratelimit-reset'),
    }
  },
  async graphql(query, vars) {
    const args = ['api', 'graphql', '-f', `query=${query}`]
    for (const [k, v] of Object.entries(vars))
      if (v != null) args.push(typeof v === 'number' ? '-F' : '-f', `${k}=${v}`)
    const { stdout } = await run('gh', args, { maxBuffer: 64 << 20 })
    return JSON.parse(stdout).data
  },
}
