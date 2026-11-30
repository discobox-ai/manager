// GitHub over fetch with GH_TOKEN. Reads are GraphQL, one query per
// repository per run (plus a page per further 100 open issues); writes are
// REST, because the manager's role (roles/github-manager.json) allows
// GraphQL queries only, never mutations.
import type { Box } from './discobox.ts'

export type CheckState = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | 'NONE'
export type Mergeable = 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'

export type Comment = { author: string; at: string; body: string }
export type LabelEvent = { label: string; at: string }

/** An open pull request. Only open ones are ever labelled (github skill, Closing). */
export type OpenPr = {
  state: 'OPEN'
  repo: string
  number: number
  title: string
  author: string
  body: string
  isDraft: boolean
  headOid: string
  headCommittedAt: string
  baseRef: string
  mergeable: Mergeable
  changedFiles: number
  files: string[]
  labels: string[]
  comments: Comment[]
  ci: CheckState
  updatedAt: string
  closes: { number: number; state: string; labels: string[] }[]
  labelEvents: LabelEvent[]
  /** Login → state of each reviewer's latest opinionated review. */
  reviews: Record<string, string>
}

export type OpenIssue = {
  repo: string
  number: number
  title: string
  author: string
  labels: string[]
  /** The last ten comments, oldest first, without bodies. */
  comments: { author: string; at: string }[]
}

/** An issue or PR a box's tags point at, read by number whatever its state. */
export type Lookup =
  | { kind: 'issue'; number: number; state: 'OPEN' | 'CLOSED' }
  | { kind: 'pr'; number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; body: string }

/** An open issue labelled status/waiting-external, with what the rule needs. */
export type WaitingIssue = {
  repo: string
  number: number
  author: string
  labelEvents: LabelEvent[]
  comments: Comment[]
}

export type RepoState = {
  name: string
  /** The default branch has no checks at all: its PRs count as green. */
  noCI: boolean
  baseHead: string
  prs: OpenPr[]
  issues: OpenIssue[]
  lookups: Map<number, Lookup>
  waiting: WaitingIssue[]
  /** A page of PRs or issues was not read (over 100 open PRs). */
  truncated: string[]
}

export interface GitHub {
  readRepo(repo: string, lookups: number[]): Promise<RepoState>
  addLabels(repo: string, number: number, labels: string[]): Promise<void>
  removeLabel(repo: string, number: number, label: string): Promise<void>
  comment(repo: string, number: number, body: string): Promise<void>
  closeIssue(repo: string, number: number, reason: 'completed' | 'not_planned'): Promise<void>
}

/** A PR that mentions an issue (its timeline's cross-references). */
export type IssueRef = {
  repo: string
  number: number
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  body: string
  files: string[]
}

/** One issue, read whole for a launch: its body, verdict comments and PRs. */
export type IssueDetail = {
  repo: string
  number: number
  title: string
  state: 'OPEN' | 'CLOSED'
  author: string
  body: string
  labels: string[]
  milestone: string
  createdAt: string
  /** The last 100 comments, oldest first, with bodies. */
  comments: Comment[]
  refs: IssueRef[]
}

/** An open issue as `factory launch next` ranks it. */
export type QueueIssue = {
  repo: string
  number: number
  title: string
  author: string
  createdAt: string
  labels: string[]
  milestone: string
  body: string
}

/** A repository's labels (is it migrated?) and every open issue. */
export type Queue = { repo: string; labels: string[]; issues: QueueIssue[] }

/** The reads a launch makes, beyond the heartbeat's per-repository one. */
export interface IssueReader {
  readIssue(repo: string, number: number): Promise<IssueDetail>
  readQueue(repo: string): Promise<Queue>
}

const API = 'https://api.github.com'

const PR_FIELDS = `
  number title body author{login} isDraft headRefOid baseRefName mergeable changedFiles updatedAt
  labels(first:30){nodes{name}}
  files(first:30){nodes{path}}
  comments(last:30){nodes{body createdAt author{login}}}
  commits(last:1){nodes{commit{committedDate statusCheckRollup{state}}}}
  closingIssuesReferences(first:10){nodes{number state labels(first:30){nodes{name}}}}
  timelineItems(last:30,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt label{name}}}}
  latestOpinionatedReviews(first:20){nodes{state author{login}}}`

const ISSUES = (after: boolean) => `
  issues(states:OPEN,first:100${after ? ',after:$after' : ''}){pageInfo{hasNextPage endCursor}
    nodes{number title author{login} labels(first:30){nodes{name}} comments(last:10){nodes{createdAt author{login}}}}}`

export function repoQuery(lookups: number[]): string {
  const look = lookups
    .map(
      (n) => `n${n}: issueOrPullRequest(number:${n}){__typename
        ... on Issue{number state}
        ... on PullRequest{number state body}}`,
    )
    .join('\n')
  return `query($owner:String!,$name:String!,$q:String!){
  repository(owner:$owner,name:$name){
    defaultBranchRef{target{oid ... on Commit{statusCheckRollup{state}}}}
    pullRequests(states:OPEN,first:100){pageInfo{hasNextPage} nodes{${PR_FIELDS}}}
    ${ISSUES(false)}
    ${look}
  }
  waiting: search(query:$q,type:ISSUE,first:100){nodes{... on Issue{
    number author{login}
    timelineItems(last:50,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt label{name}}}}
    comments(last:30){nodes{createdAt author{login} body}}}}}
}`
}

const ISSUE_PAGE = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){${ISSUES(true)}}}`

type J = Record<string, any> // raw GraphQL JSON

export const ISSUE_QUERY = `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){
  issue(number:$n){number title state body createdAt author{login} milestone{title}
    labels(first:50){nodes{name}}
    comments(last:100){nodes{body createdAt author{login}}}
    timelineItems(last:50,itemTypes:[CROSS_REFERENCED_EVENT]){nodes{... on CrossReferencedEvent{
      source{... on PullRequest{number state body repository{nameWithOwner} files(first:50){nodes{path}}}}}}}}}}`

export const QUEUE_QUERY = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){
  labels(first:100){nodes{name}}
  issues(states:OPEN,first:100,after:$after){pageInfo{hasNextPage endCursor}
    nodes{number title body createdAt author{login} milestone{title} labels(first:50){nodes{name}}}}}}`

const login = (a: J | null | undefined): string => (a && typeof a.login === 'string' ? a.login : '')
const names = (c: J | null | undefined): string[] =>
  (c?.nodes ?? []).map((n: J) => n.name as string)
const events = (c: J | null | undefined): LabelEvent[] =>
  (c?.nodes ?? [])
    .filter((n: J) => n?.label?.name)
    .map((n: J) => ({ label: n.label.name as string, at: n.createdAt as string }))

export function parsePr(repo: string, noCI: boolean, n: J): OpenPr {
  const commit = n.commits?.nodes?.[0]?.commit
  const rollup = commit?.statusCheckRollup?.state as CheckState | undefined
  const reviews: Record<string, string> = {}
  for (const r of n.latestOpinionatedReviews?.nodes ?? []) reviews[login(r.author)] = r.state
  return {
    state: 'OPEN',
    repo,
    number: n.number,
    title: n.title ?? '',
    author: login(n.author),
    body: n.body ?? '',
    isDraft: !!n.isDraft,
    headOid: n.headRefOid ?? '',
    headCommittedAt: commit?.committedDate ?? '',
    baseRef: n.baseRefName ?? '',
    mergeable: (n.mergeable ?? 'UNKNOWN') as Mergeable,
    changedFiles: n.changedFiles ?? 0,
    files: (n.files?.nodes ?? []).map((f: J) => f.path as string),
    labels: names(n.labels),
    comments: (n.comments?.nodes ?? []).map((c: J) => ({
      author: login(c.author),
      at: c.createdAt,
      body: c.body ?? '',
    })),
    ci: rollup ?? (noCI ? 'SUCCESS' : 'NONE'),
    updatedAt: n.updatedAt ?? '',
    closes: (n.closingIssuesReferences?.nodes ?? []).map((i: J) => ({
      number: i.number,
      state: i.state,
      labels: names(i.labels),
    })),
    labelEvents: events(n.timelineItems),
    reviews,
  }
}

const parseIssue = (repo: string, n: J): OpenIssue => ({
  repo,
  number: n.number,
  title: n.title ?? '',
  author: login(n.author),
  labels: names(n.labels),
  comments: (n.comments?.nodes ?? []).map((c: J) => ({ author: login(c.author), at: c.createdAt })),
})

/** Builds a RepoState from the first page's JSON (`data`) and later issue pages. */
export function parseRepo(repo: string, data: J, issuePages: J[] = []): RepoState {
  const r = data.repository
  if (!r) throw new Error(`${repo}: no repository in the GraphQL answer`)
  const noCI = r.defaultBranchRef?.target?.statusCheckRollup == null
  const lookups = new Map<number, Lookup>()
  for (const [k, v] of Object.entries(r as J)) {
    if (!k.startsWith('n') || !v || typeof v !== 'object' || !('__typename' in v)) continue
    const x = v as J
    if (x.__typename === 'Issue')
      lookups.set(x.number, { kind: 'issue', number: x.number, state: x.state })
    else if (x.__typename === 'PullRequest')
      lookups.set(x.number, { kind: 'pr', number: x.number, state: x.state, body: x.body ?? '' })
  }
  const issues = [r.issues, ...issuePages.map((p) => p.repository?.issues)]
    .flatMap((c: J | undefined) => c?.nodes ?? [])
    .map((n: J) => parseIssue(repo, n))
  const truncated: string[] = []
  if (r.pullRequests?.pageInfo?.hasNextPage)
    truncated.push('over 100 open PRs: only the first 100 read')
  return {
    name: repo,
    noCI,
    baseHead: r.defaultBranchRef?.target?.oid ?? '',
    prs: (r.pullRequests?.nodes ?? []).map((n: J) => parsePr(repo, noCI, n)),
    issues,
    lookups,
    waiting: (data.waiting?.nodes ?? [])
      .filter((n: J) => n && typeof n.number === 'number')
      .map((n: J) => ({
        repo,
        number: n.number,
        author: login(n.author),
        labelEvents: events(n.timelineItems),
        comments: (n.comments?.nodes ?? []).map((c: J) => ({
          author: login(c.author),
          at: c.createdAt,
          body: c.body ?? '',
        })),
      })),
    truncated,
  }
}

export function parseIssueDetail(repo: string, data: J): IssueDetail {
  const i = data.repository?.issue
  if (!i) throw new Error(`${repo}: no such issue`)
  const refs: IssueRef[] = []
  for (const n of (i.timelineItems?.nodes ?? []) as J[]) {
    const src = n?.source
    if (!src || typeof src.number !== 'number') continue
    refs.push({
      repo: src.repository?.nameWithOwner ?? repo,
      number: src.number,
      state: src.state,
      body: src.body ?? '',
      files: (src.files?.nodes ?? []).map((f: J) => f.path as string),
    })
  }
  return {
    repo,
    number: i.number,
    title: i.title ?? '',
    state: i.state,
    author: login(i.author),
    body: i.body ?? '',
    labels: names(i.labels),
    milestone: i.milestone?.title ?? '',
    createdAt: i.createdAt ?? '',
    comments: (i.comments?.nodes ?? []).map((c: J) => ({
      author: login(c.author),
      at: c.createdAt,
      body: c.body ?? '',
    })),
    refs,
  }
}

export function parseQueue(repo: string, pages: J[]): Queue {
  const first = pages[0]?.repository
  if (!first) throw new Error(`${repo}: no repository in the GraphQL answer`)
  return {
    repo,
    labels: names(first.labels),
    issues: pages
      .flatMap((p) => (p.repository?.issues?.nodes ?? []) as J[])
      .map((n) => ({
        repo,
        number: n.number,
        title: n.title ?? '',
        author: login(n.author),
        createdAt: n.createdAt ?? '',
        labels: names(n.labels),
        milestone: n.milestone?.title ?? '',
        body: n.body ?? '',
      })),
  }
}

/** Numbers a box's tags point at that the open lists may not hold. */
export function lookupsFor(repo: string, boxes: Box[]): number[] {
  const out = new Set<number>()
  for (const b of boxes) {
    if (b.tags.repo !== repo) continue
    for (const k of ['pr', 'issue'] as const) {
      const n = Number(b.tags[k])
      if (Number.isInteger(n) && n > 0) out.add(n)
    }
  }
  return [...out].sort((a, b) => a - b)
}

export class FetchGitHub implements GitHub, IssueReader {
  private readonly token: string
  constructor(token: string) {
    if (!token) throw new Error('GH_TOKEN is empty: run eval "$(discobox-access env)"')
    this.token = token
  }

  private async request(method: string, path: string, body?: unknown): Promise<J> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `bearer ${this.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`)
    return text ? (JSON.parse(text) as J) : {}
  }

  async graphql(query: string, variables: Record<string, unknown>): Promise<J> {
    const out = await this.request('POST', '/graphql', { query, variables })
    // A number that is neither an issue nor a PR answers NOT_FOUND for its
    // alias alone; anything else is a failed read.
    const errors = ((out.errors ?? []) as J[]).filter((e) => e.type !== 'NOT_FOUND')
    if (errors.length > 0 || !out.data) {
      throw new Error(`GraphQL: ${errors.map((e) => e.message).join('; ') || 'no data'}`)
    }
    return out.data
  }

  async readRepo(repo: string, lookups: number[]): Promise<RepoState> {
    const [owner, name] = repo.split('/')
    const q = `repo:${repo} is:issue is:open label:status/waiting-external`
    const first = await this.graphql(repoQuery(lookups), { owner, name, q })
    const pages: J[] = []
    let info = first.repository?.issues?.pageInfo
    while (info?.hasNextPage) {
      const page = await this.graphql(ISSUE_PAGE, { owner, name, after: info.endCursor })
      pages.push(page)
      info = page.repository?.issues?.pageInfo
    }
    return parseRepo(repo, first, pages)
  }

  async readIssue(repo: string, number: number): Promise<IssueDetail> {
    const [owner, name] = repo.split('/')
    return parseIssueDetail(repo, await this.graphql(ISSUE_QUERY, { owner, name, n: number }))
  }

  async readQueue(repo: string): Promise<Queue> {
    const [owner, name] = repo.split('/')
    const pages: J[] = []
    let after: string | null = null
    do {
      const page = await this.graphql(QUEUE_QUERY, { owner, name, after })
      pages.push(page)
      const info = page.repository?.issues?.pageInfo
      after = info?.hasNextPage ? (info.endCursor as string) : null
    } while (after)
    return parseQueue(repo, pages)
  }

  async addLabels(repo: string, number: number, labels: string[]): Promise<void> {
    await this.request('POST', `/repos/${repo}/issues/${number}/labels`, { labels })
  }

  async removeLabel(repo: string, number: number, label: string): Promise<void> {
    const path = `/repos/${repo}/issues/${number}/labels/${encodeURIComponent(label)}`
    try {
      await this.request('DELETE', path)
    } catch (e) {
      // Already off: the label isn't there to remove.
      if (!/: 404 /.test((e as Error).message)) throw e
    }
  }

  async comment(repo: string, number: number, body: string): Promise<void> {
    await this.request('POST', `/repos/${repo}/issues/${number}/comments`, { body })
  }

  async closeIssue(
    repo: string,
    number: number,
    reason: 'completed' | 'not_planned',
  ): Promise<void> {
    await this.request('PATCH', `/repos/${repo}/issues/${number}`, {
      state: 'closed',
      state_reason: reason,
    })
  }
}
