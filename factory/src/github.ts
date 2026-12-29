// GitHub over fetch with GH_TOKEN. Reads are GraphQL, one query per
// repository per run (plus a page per further 100 open issues); writes are
// REST, except the two project mutations that set a Status in the Factory
// project (src/status.ts), the only mutations the manager's role
// (roles/github-manager.json) allows.
import type { Box } from './discobox.ts'
import type {
  ItemStatus,
  ItemStatusReader,
  ProjectItem,
  ProjectItemsReader,
  ProjectWriter,
} from './status.ts'
import { statusEventsIn, statusesIn } from './status.ts'

export type CheckState = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | 'NONE'
export type Mergeable = 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'

export type Comment = { author: string; at: string; body: string }
/** A label put on an issue or PR, and who put it on, when GitHub said. */
export type LabelEvent = { label: string; at: string; by?: string }

/** A Status change on an item in the Factory project (ProjectV2ItemStatusChangedEvent). */
export type StatusEvent = { status: string; previous: string; at: string; by?: string }

/**
 * What an issue or PR carries from the Factory project (manager.yaml
 * github.project), read only while it's on (src/status.ts): undefined
 * otherwise.
 */
export type ProjectFields = {
  /** The issue's or PR's node id. */
  nodeId?: string
  /** Its item in the project; undefined when it isn't in it. */
  projectItemId?: string
  /** Its Status there; '' when it has none. */
  projectStatus?: string
  /** Its Status changes in the project, oldest first (read once status comes from it). */
  statusEvents?: StatusEvent[]
}

/** An open pull request. Only open ones are ever labelled (github skill, Closing). */
export type OpenPr = ProjectFields & {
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
  closes: {
    number: number
    state: string
    labels: string[]
    /** Its repository, when GitHub said: a PR can close an issue elsewhere. */
    repo?: string
    milestone?: Milestone | null
    /** Its assignees, the sponsors (owner, 2026-12-11). */
    assignees?: string[]
  }[]
  labelEvents: LabelEvent[]
  /** Login → state of each reviewer's latest opinionated review. */
  reviews: Record<string, string>
  milestone: Milestone | null
  /** Logins assigned to it. */
  assignees: string[]
}

export type Milestone = { number: number; title: string }

export type OpenIssue = ProjectFields & {
  repo: string
  number: number
  title: string
  author: string
  labels: string[]
  /** The last ten comments, oldest first, without bodies. */
  comments: { author: string; at: string }[]
  /** The last twenty labels put on it, oldest first. */
  labelEvents: LabelEvent[]
  milestone?: Milestone | null
  /** Logins assigned to it. */
  assignees?: string[]
  /**
   * The last triage verdict (`**Triage` comment), read only for the issues
   * readRepo's VerdictScope picks: undefined otherwise, or when it has none.
   */
  verdict?: VerdictComment
  /**
   * For a status/blocked issue: the issues and PRs (same repository) named by
   * the newest comment that says what it's blocked on; read only for blocked
   * issues, undefined when no comment names one.
   */
  blockers?: number[]
}

/** A comment with its body and its last edit (a re-triage edits its verdict). */
export type VerdictComment = { author: string; at: string; editedAt: string; body: string }

/**
 * Whose verdicts to read: the issues a live triage box holds, and any issue
 * with no status label that one of these authors commented on since its
 * last status label (a verdict its box didn't live to see applied).
 */
export type VerdictScope = { issues: number[]; authors: string[] }

/** An issue or PR a box's tags point at, read by number whatever its state. */
export type Lookup =
  | { kind: 'issue'; number: number; state: 'OPEN' | 'CLOSED' }
  | { kind: 'pr'; number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; body: string }

/** An open issue labelled status/waiting-external, with what the rule needs. */
export type WaitingIssue = ProjectFields & {
  repo: string
  number: number
  author: string
  labelEvents: LabelEvent[]
  comments: Comment[]
}

export type RepoState = {
  name: string
  /** Every label the repository has (is it migrated? does a verdict's label exist?). */
  labels: string[]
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
  readRepo(repo: string, lookups: number[], verdicts?: VerdictScope): Promise<RepoState>
  addLabels(repo: string, number: number, labels: string[]): Promise<void>
  removeLabel(repo: string, number: number, label: string): Promise<void>
  comment(repo: string, number: number, body: string): Promise<void>
  closeIssue(repo: string, number: number, reason: 'completed' | 'not_planned'): Promise<void>
  /** Sets an issue's or PR's milestone, by the milestone's number. */
  setMilestone(repo: string, number: number, milestone: number): Promise<void>
  addAssignee(repo: string, number: number, login: string): Promise<void>
  removeAssignee(repo: string, number: number, login: string): Promise<void>
}

/** For commands that read no GitHub: every call fails, naming why. */
export const noGitHub: GitHub = {
  readRepo: () => Promise.reject(new Error('not read')),
  addLabels: () => Promise.reject(new Error('no GitHub here')),
  removeLabel: () => Promise.reject(new Error('no GitHub here')),
  comment: () => Promise.reject(new Error('no GitHub here')),
  closeIssue: () => Promise.reject(new Error('no GitHub here')),
  setMilestone: () => Promise.reject(new Error('no GitHub here')),
  addAssignee: () => Promise.reject(new Error('no GitHub here')),
  removeAssignee: () => Promise.reject(new Error('no GitHub here')),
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
export type IssueDetail = ProjectFields & {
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
  /** The repository's labels (the first 100), when read. */
  repoLabels?: string[]
}

/** An open issue as `factory launch next` ranks it. */
export type QueueIssue = ProjectFields & {
  repo: string
  number: number
  title: string
  author: string
  createdAt: string
  labels: string[]
  milestone: string
  body: string
  /** Logins assigned to it. */
  assignees?: string[]
  /** The last twenty labels put on it, oldest first, with who put each on. */
  labelEvents?: LabelEvent[]
}

/** A repository's labels (is it migrated?) and every open issue. */
export type Queue = { repo: string; labels: string[]; issues: QueueIssue[] }

/** The reads a launch makes, beyond the heartbeat's per-repository one. */
export interface IssueReader {
  readIssue(repo: string, number: number): Promise<IssueDetail>
  readQueue(repo: string): Promise<Queue>
}

/** The search Norm's snapshot is built from (src/snapshot.ts). */
export interface SnapshotReader {
  /** Every node of a GraphQL issue search, page by page. */
  searchAll(query: string, q: string): Promise<J[]>
}

/** A label as the REST API gives it. */
export type RepoLabel = { name: string; color: string; description: string }

/** The owner's label writes (`factory labels`): the bot has Triage, and can't. */
export interface LabelAdmin {
  listLabels(repo: string): Promise<RepoLabel[]>
  createLabel(repo: string, l: RepoLabel): Promise<void>
  updateLabel(repo: string, l: RepoLabel): Promise<void>
}

const API = 'https://api.github.com'

/** What a read fetches from the Factory project (src/status.ts projectRead); undefined: nothing. */
export type ProjectRead =
  | { owner: string; number: number; events: boolean; cutoverAt?: string }
  | undefined

/**
 * An issue's or PR's node id and project items (any project: GraphQL can't
 * filter them, so parseProject keeps the one configured), and, once status
 * is read from the project, its Status changes. Nothing when the project is
 * off, so the queries are as they were.
 */
export function projectFields(p: ProjectRead): string {
  if (!p) return ''
  const owner = `owner{... on Organization{login} ... on User{login}}`
  const items = `id projectItems(first:10){nodes{id project{number ${owner}} fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}}}}`
  if (!p.events) return ` ${items}`
  return ` ${items} statusEvents: timelineItems(last:20,itemTypes:[PROJECT_V2_ITEM_STATUS_CHANGED_EVENT]){nodes{... on ProjectV2ItemStatusChangedEvent{createdAt status previousStatus actor{login} project{number ${owner}}}}}`
}

const prFields = (p: ProjectRead): string => `${PR_FIELDS}${projectFields(p)}`

const PR_FIELDS = `
  number title body author{login} isDraft headRefOid baseRefName mergeable changedFiles updatedAt
  milestone{number title} assignees(first:10){nodes{login}}
  labels(first:30){nodes{name}}
  files(first:30){nodes{path}}
  comments(last:30){nodes{body createdAt author{login}}}
  commits(last:1){nodes{commit{committedDate statusCheckRollup{state}}}}
  closingIssuesReferences(first:10){nodes{number state repository{nameWithOwner} milestone{number title} labels(first:30){nodes{name}} assignees(first:10){nodes{login}}}}
  timelineItems(last:30,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt label{name}}}}
  latestOpinionatedReviews(first:20){nodes{state author{login}}}`

// Open PRs come a page at a time: each carries comments, files and
// timelines, and 100 of them in one query timed out at GitHub's gateway
// (502 on discobox-ai/discobox at 123 open PRs, 2026-12-04).
export const PR_PAGE_SIZE = 20

const prPage = (
  p: ProjectRead,
) => `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){
  pullRequests(states:OPEN,first:${PR_PAGE_SIZE},after:$after){pageInfo{hasNextPage endCursor} nodes{${prFields(p)}}}}}`

const ISSUES = (after: boolean, p?: ProjectRead, first = 100) => `
  issues(states:OPEN,first:${first}${after ? ',after:$after' : ''}){pageInfo{hasNextPage endCursor}
    nodes{number title author{login} milestone{number title} assignees(first:10){nodes{login}} labels(first:30){nodes{name}} comments(last:10){nodes{createdAt author{login}}}
      timelineItems(last:20,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt label{name} actor{login}}}}${projectFields(p)}}}`

/**
 * Page sizes for a repository's first read. GraphQL charges by the page
 * size asked for, not by what comes back, so a repository with three open
 * issues read at first:100 costs as much as one with a hundred (co-owner,
 * 2026-12-21: "Make reads cheaper"). The smallest size that holds the open
 * count; more pages follow at full size when it grew in between.
 */
export const ISSUE_SIZES = [10, 25, 50, 100]
export const PR_SIZES = [5, 10, PR_PAGE_SIZE]
export const pageSize = (count: number, sizes: number[]): number =>
  sizes.find((s) => s >= count) ?? sizes[sizes.length - 1]!

/** One point: a repository's open issue and PR counts, to size its read. */
export const COUNT_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){
  issues(states:OPEN){totalCount} pullRequests(states:OPEN){totalCount}}}`

export function repoQuery(
  lookups: number[],
  p?: ProjectRead,
  size: { issues: number; prs: number } = { issues: 100, prs: PR_PAGE_SIZE },
): string {
  const look = lookups
    .map(
      (n) => `n${n}: issueOrPullRequest(number:${n}){__typename
        ... on Issue{number state}
        ... on PullRequest{number state body}}`,
    )
    .join('\n')
  // With status from the project, the waiting-external issues come from
  // its Status (readRepo), so the label search would only spend points.
  const search = p?.events
    ? ''
    : `
  waiting: search(query:$q,type:ISSUE,first:100){nodes{... on Issue{
    number author{login}
    timelineItems(last:50,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt label{name}}}}
    comments(last:30){nodes{createdAt author{login} body}}}}}`
  return `query($owner:String!,$name:String!${search ? ',$q:String!' : ''}){
  repository(owner:$owner,name:$name){
    labels(first:100){pageInfo{hasNextPage endCursor} nodes{name}}
    defaultBranchRef{target{oid ... on Commit{statusCheckRollup{state}}}}
    pullRequests(states:OPEN,first:${size.prs}){pageInfo{hasNextPage endCursor} nodes{${prFields(p)}}}
    ${ISSUES(false, p, size.issues)}
    ${look}
  }${search}
}`
}

const LABEL_PAGE = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){
  labels(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{name}}}}`

/** The second read, only when issues need it: their last 30 comments, with bodies. */
export function verdictQuery(numbers: number[]): string {
  const look = numbers
    .map(
      (n) =>
        `v${n}: issue(number:${n}){comments(last:30){nodes{body createdAt lastEditedAt author{login}}}}`,
    )
    .join('\n')
  return `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${look}}}`
}

const issuePage = (p: ProjectRead) =>
  `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){${ISSUES(true, p)}}}`

/**
 * Once status comes from the project: the issues it shows Waiting external,
 * read as the waiting-external rule needs them (the label search can't find
 * them).
 */
export function waitingQuery(numbers: number[], p: ProjectRead): string {
  const look = numbers
    .map(
      (n) => `w${n}: issue(number:${n}){number author{login}
    timelineItems(last:50,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt label{name}}}}
    comments(last:30){nodes{createdAt author{login} body}}${projectFields(p)}}`,
    )
    .join('\n')
  return `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${look}}}`
}

type J = Record<string, any> // raw GraphQL JSON

export const issueQuery = (
  p?: ProjectRead,
) => `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){
  labels(first:100){nodes{name}}
  issue(number:$n){number title state body createdAt author{login} milestone{title}
    labels(first:50){nodes{name}}
    comments(last:100){nodes{body createdAt author{login}}}
    timelineItems(last:50,itemTypes:[CROSS_REFERENCED_EVENT]){nodes{... on CrossReferencedEvent{
      source{... on PullRequest{number state body repository{nameWithOwner} files(first:50){nodes{path}}}}}}}${projectFields(p)}}}}`
export const ISSUE_QUERY = issueQuery()

export const queueQuery = (
  p?: ProjectRead,
) => `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){
  labels(first:100){nodes{name}}
  issues(states:OPEN,first:100,after:$after){pageInfo{hasNextPage endCursor}
    nodes{number title body createdAt author{login} milestone{title} labels(first:50){nodes{name}}
      assignees(first:10){nodes{login}}
      timelineItems(last:20,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt label{name} actor{login}}}}${projectFields(p)}}}}}`
export const QUEUE_QUERY = queueQuery()

const login = (a: J | null | undefined): string => (a && typeof a.login === 'string' ? a.login : '')
const names = (c: J | null | undefined): string[] =>
  (c?.nodes ?? []).map((n: J) => n.name as string)
const logins = (c: J | null | undefined): string[] =>
  (c?.nodes ?? []).map((n: J) => login(n)).filter((l: string) => l !== '')
const milestoneOf = (m: J | null | undefined): Milestone | null =>
  m && typeof m.number === 'number' ? { number: m.number, title: String(m.title ?? '') } : null
const events = (c: J | null | undefined): LabelEvent[] =>
  (c?.nodes ?? [])
    .filter((n: J) => n?.label?.name)
    .map((n: J) => {
      const by = login(n.actor)
      return { label: n.label.name as string, at: n.createdAt as string, ...(by ? { by } : {}) }
    })

/** Whether a project in an answer is the configured one. */
const isProject = (x: J | null | undefined, p: { owner: string; number: number }): boolean =>
  !!x && x.number === p.number && (x.owner?.login ?? p.owner) === p.owner

/**
 * The project fields of an issue or PR node, for the configured project:
 * none when the project wasn't read (no `id` in the node) or `p` is unset.
 */
export function parseProject(n: J, p?: { owner: string; number: number }): ProjectFields {
  if (!p || typeof n?.id !== 'string') return {}
  const item = ((n.projectItems?.nodes ?? []) as J[]).find((i) => isProject(i?.project, p))
  const out: ProjectFields = { nodeId: n.id }
  if (item) {
    out.projectItemId = item.id as string
    out.projectStatus = (item.fieldValueByName?.name as string | undefined) ?? ''
  }
  if (n.statusEvents)
    out.statusEvents = ((n.statusEvents.nodes ?? []) as J[])
      .filter((e) => e && typeof e.status === 'string' && isProject(e.project, p))
      .map((e) => {
        const by = login(e.actor)
        return {
          status: e.status as string,
          previous: (e.previousStatus as string) ?? '',
          at: e.createdAt as string,
          ...(by ? { by } : {}),
        }
      })
  return out
}

export function parsePr(
  repo: string,
  noCI: boolean,
  n: J,
  p?: { owner: string; number: number },
): OpenPr {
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
      ...(i.repository?.nameWithOwner ? { repo: i.repository.nameWithOwner as string } : {}),
      milestone: milestoneOf(i.milestone),
      ...(i.assignees ? { assignees: logins(i.assignees) } : {}),
    })),
    labelEvents: events(n.timelineItems),
    reviews,
    milestone: milestoneOf(n.milestone),
    assignees: logins(n.assignees),
    ...parseProject(n, p),
  }
}

const parseIssue = (repo: string, n: J, p?: { owner: string; number: number }): OpenIssue => ({
  repo,
  number: n.number,
  title: n.title ?? '',
  author: login(n.author),
  labels: names(n.labels),
  comments: (n.comments?.nodes ?? []).map((c: J) => ({ author: login(c.author), at: c.createdAt })),
  labelEvents: events(n.timelineItems),
  milestone: milestoneOf(n.milestone),
  assignees: logins(n.assignees),
  ...parseProject(n, p),
})

/**
 * The latest time a status/* label went on, or '' when none did (in the
 * events read). `events` is the issue's status changes as statusEventsOf
 * gives them, once the project is the source; its label events otherwise.
 */
export const statusSince = (i: OpenIssue, events: LabelEvent[] = i.labelEvents): string =>
  events
    .filter((e) => e.label.startsWith('status/'))
    .map((e) => e.at)
    .sort()
    .at(-1) ?? ''

/** The issues whose verdict the triage-verdict rule needs (VerdictScope). */
export function verdictCandidates(
  issues: OpenIssue[],
  scope: VerdictScope,
  /** Status as the source has it (src/status.ts statusesOf); the labels by default. */
  statuses: (i: OpenIssue) => string[] = (i) => i.labels.filter((l) => l.startsWith('status/')),
  events: (i: OpenIssue) => LabelEvent[] = (i) => i.labelEvents,
): number[] {
  return issues
    .filter((i) => {
      if (scope.issues.includes(i.number)) return true
      // An issue with a status is past triage, unless it's in progress with
      // no type yet: a triage box marks it in progress, and once that box
      // is gone its verdict would otherwise never be read (2026-12-12:
      // seven verdicts posted, none applied).
      const st = statuses(i)
      const untyped = !i.labels.some((l) => l.startsWith('type/'))
      const triaging = untyped && st.includes('status/in-progress')
      if (!triaging && st.length > 0) return false
      const since = statusSince(i, events(i))
      return i.comments.some((c) => scope.authors.includes(c.author) && c.at > since)
    })
    .map((i) => i.number)
}

/** A comment that says what an issue is blocked on. */
const BLOCKING = /\bblock(ed|s|ing)?\b|\bwaits?\s+(on|for)\b|\buntil\b/i

/**
 * The numbers (same repository) the newest blocking comment of each issue in
 * a verdictQuery answer names: `#N`, or `<repo>#N` for this repository.
 */
/**
 * An issue or PR reference in a comment: `#N`, `name#N` (the same owner) or
 * `owner/name#N`. A short `vm#294` names discobox-ai/vm, never the comment's
 * own repository (2026-12-12: the parsers read it as #294 here).
 */
const REF = /(?<![\w/.-])((?:[\w.-]+\/)?[\w.-]+)?#(\d+)\b/g

/** Whether a reference's repository part (none, `name`, or `owner/name`) is `self` (`owner/name`, lowercase). */
function sameRepo(part: string | undefined, self: string): boolean {
  if (!part) return true
  const p = part.toLowerCase()
  return p.includes('/') ? p === self : `${self.split('/')[0]}/${p}` === self
}

/**
 * The same-repository issues and PRs the newest blocking comment in
 * `comments` names, the item itself left out (parseBlockers, for one item's
 * comments already read).
 */
export function blockersOf(comments: Comment[], self: number, repo: string): number[] {
  const c = comments.filter((x) => BLOCKING.test(x.body)).at(-1)
  if (!c) return []
  const refs = new Set<number>()
  for (const m of c.body.matchAll(REF)) {
    if (!sameRepo(m[1], repo.toLowerCase())) continue
    const r = Number(m[2])
    if (r !== self) refs.add(r)
  }
  return [...refs].sort((x, y) => x - y)
}

export function parseBlockers(data: J, repo: string): Map<number, number[]> {
  const out = new Map<number, number[]>()
  const self = repo.toLowerCase()
  for (const [k, v] of Object.entries((data.repository ?? {}) as J)) {
    const n = Number(k.slice(1))
    if (!k.startsWith('v') || !Number.isInteger(n) || !v) continue
    const c = ((v as J).comments?.nodes ?? [])
      .filter((x: J) => typeof x?.body === 'string' && BLOCKING.test(x.body))
      .at(-1) as J | undefined
    if (!c) continue
    const refs = new Set<number>()
    for (const m of (c.body as string).matchAll(REF)) {
      if (!sameRepo(m[1], self)) continue
      const r = Number(m[2])
      if (r !== n) refs.add(r)
    }
    if (refs.size > 0)
      out.set(
        n,
        [...refs].sort((a, b) => a - b),
      )
  }
  return out
}

/** The last `**Triage` comment of each issue in a verdictQuery answer. */
export function parseVerdicts(data: J): Map<number, VerdictComment> {
  const out = new Map<number, VerdictComment>()
  for (const [k, v] of Object.entries((data.repository ?? {}) as J)) {
    const n = Number(k.slice(1))
    if (!k.startsWith('v') || !Number.isInteger(n) || !v) continue
    const found = ((v as J).comments?.nodes ?? [])
      .filter((c: J) => typeof c?.body === 'string' && c.body.startsWith('**Triage'))
      .at(-1) as J | undefined
    if (found)
      out.set(n, {
        author: login(found.author),
        at: found.createdAt,
        editedAt: found.lastEditedAt ?? '',
        body: found.body,
      })
  }
  return out
}

/** Builds a RepoState from the first page's JSON (`data`) and later issue pages. */
export function parseRepo(
  repo: string,
  data: J,
  issuePages: J[] = [],
  labelPages: J[] = [],
  prPages: J[] = [],
  project?: { owner: string; number: number },
): RepoState {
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
    .map((n: J) => parseIssue(repo, n, project))
  const truncated: string[] = []
  const prConns = [r.pullRequests, ...prPages.map((p) => p.repository?.pullRequests)]
  if (prConns.at(-1)?.pageInfo?.hasNextPage)
    truncated.push(`over ${prConns.length * PR_PAGE_SIZE} open PRs: only the first pages read`)
  const labels = [r.labels, ...labelPages.map((p) => p.repository?.labels)].flatMap((c: J) =>
    names(c),
  )
  return {
    name: repo,
    labels,
    noCI,
    baseHead: r.defaultBranchRef?.target?.oid ?? '',
    prs: prConns
      .flatMap((c: J | undefined) => c?.nodes ?? [])
      .map((n: J) => parsePr(repo, noCI, n, project)),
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

/** The waiting issues in a waitingQuery answer. */
export function parseWaiting(
  repo: string,
  data: J,
  p?: { owner: string; number: number },
): WaitingIssue[] {
  return Object.entries((data.repository ?? {}) as J)
    .filter(([k, v]) => k.startsWith('w') && v && typeof (v as J).number === 'number')
    .map(([, v]) => {
      const n = v as J
      return {
        repo,
        number: n.number as number,
        author: login(n.author),
        labelEvents: events(n.timelineItems),
        comments: (n.comments?.nodes ?? []).map((c: J) => ({
          author: login(c.author),
          at: c.createdAt,
          body: c.body ?? '',
        })),
        ...parseProject(n, p),
      }
    })
}

export function parseIssueDetail(
  repo: string,
  data: J,
  p?: { owner: string; number: number },
): IssueDetail {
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
    ...(data.repository.labels ? { repoLabels: names(data.repository.labels) } : {}),
    ...parseProject(i, p),
  }
}

export function parseQueue(repo: string, pages: J[], p?: { owner: string; number: number }): Queue {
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
        assignees: logins(n.assignees),
        labelEvents: events(n.timelineItems),
        ...parseProject(n, p),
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

/**
 * How many times a read is tried in all. Through the egress proxy even a
 * one-field query is sometimes cut after ~33 s (2026-12-12: three in a row
 * on discobox-ai/discobox while the same queries took 1–7 s just before).
 */
export const READ_TRIES = 5

export class HttpError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** A timeout, a dropped connection or a 5xx: worth one more try for a read. */
export function retryable(e: unknown): boolean {
  if (e instanceof HttpError) return e.status >= 500
  const name = (e as Error)?.name
  return name === 'TimeoutError' || name === 'AbortError' || e instanceof TypeError
}

export class FetchGitHub
  implements
    GitHub,
    IssueReader,
    SnapshotReader,
    LabelAdmin,
    ProjectWriter,
    ProjectItemsReader,
    ItemStatusReader
{
  private readonly token: string
  /** What reads fetch from the Factory project (src/status.ts projectRead); unset, nothing. */
  private readonly project: ProjectRead
  constructor(token: string, project?: ProjectRead) {
    if (!token) throw new Error('GH_TOKEN is empty: run eval "$(discobox-access env)"')
    this.token = token
    this.project = project
  }

  /**
   * A read (a GET, or a GraphQL query: a mutation goes through mutate) that
   * times out, is cut off, or gets a 5xx is tried again, up to READ_TRIES in
   * all: through the egress proxy GitHub sometimes takes over a minute or
   * resets the connection, and one failed page used to lose the whole
   * repository's heartbeat (2026-12-12, two hours of "not read: terminated").
   * A write is sent once, so a comment is never posted twice.
   */
  private async request(method: string, path: string, body?: unknown): Promise<J> {
    const read = method === 'GET' || path === '/graphql'
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.send(method, path, body)
      } catch (e) {
        if (!read || !retryable(e)) throw e
        const why = `${(e as Error).name}: ${(e as Error).message}`
        // Say which it was, so a heartbeat's "not read" shows whether the
        // retries ran out or something else gave up first.
        if (attempt >= READ_TRIES) throw new Error(`${why} (${method} ${path}, ${attempt} tries)`)
        process.stderr.write(`github: ${method} ${path} try ${attempt} failed (${why}); retrying\n`)
        await new Promise((r) => setTimeout(r, 2_000 * attempt))
      }
    }
  }

  /**
   * Repositories whose REST calls carry their own token: the security mirrors
   * (roles/README.md, Security mirrors), whose credential the ordinary one
   * never stands in for. The CLI fills it once from GH_SECURITY_TOKEN.
   * GraphQL keeps the ordinary token: its query route reads every repository
   * the bot can see.
   */
  static repoTokens = new Map<string, string>()

  /** The token for a REST path: a mirror's own, else the ordinary one. */
  static tokenFor(path: string, fallback: string): string {
    const m = /^\/repos\/([^/?]+\/[^/?]+)/.exec(path)
    return (m && FetchGitHub.repoTokens.get(m[1]!)) || fallback
  }

  private async send(method: string, path: string, body?: unknown): Promise<J> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `bearer ${FetchGitHub.tokenFor(path, this.token)}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
    const text = await res.text()
    if (!res.ok)
      throw new HttpError(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`, res.status)
    return text ? (JSON.parse(text) as J) : {}
  }

  async graphql(query: string, variables: Record<string, unknown>): Promise<J> {
    // FACTORY_GQL_COST=1 logs each query's point cost to stderr (what spends the budget).
    const measure = process.env.FACTORY_GQL_COST === '1' && /\}\s*$/.test(query)
    const sent = measure ? query.replace(/\}\s*$/, ' rateLimit{cost remaining}}') : query
    const out = await this.request('POST', '/graphql', { query: sent, variables })
    if (measure && out.data?.rateLimit) {
      const name =
        (query.match(/\{\s*(\w+)/)?.[1] ?? '?') + ':' + JSON.stringify(variables).slice(0, 60)
      process.stderr.write(`gql-cost ${out.data.rateLimit.cost} ${name}\n`)
    }
    // A number that is neither an issue nor a PR answers NOT_FOUND for its
    // alias alone; anything else is a failed read.
    const errors = ((out.errors ?? []) as J[]).filter((e) => e.type !== 'NOT_FOUND')
    if (errors.length > 0 || !out.data) {
      throw new Error(`GraphQL: ${errors.map((e) => e.message).join('; ') || 'no data'}`)
    }
    return out.data
  }

  async readRepo(repo: string, lookups: number[], verdicts?: VerdictScope): Promise<RepoState> {
    const [owner, name] = repo.split('/')
    const p = this.project
    const q = `repo:${repo} is:issue is:open label:status/waiting-external`
    const counts = (await this.graphql(COUNT_QUERY, { owner, name })).repository
    const size = {
      issues: pageSize(counts?.issues?.totalCount ?? 100, ISSUE_SIZES),
      prs: pageSize(counts?.pullRequests?.totalCount ?? PR_PAGE_SIZE, PR_SIZES),
    }
    const vars = p?.events ? { owner, name } : { owner, name, q }
    const first = await this.graphql(repoQuery(lookups, p, size), vars)
    const pages: J[] = []
    let info = first.repository?.issues?.pageInfo
    while (info?.hasNextPage) {
      const page = await this.graphql(issuePage(p), { owner, name, after: info.endCursor })
      pages.push(page)
      info = page.repository?.issues?.pageInfo
    }
    const labelPages: J[] = []
    let li = first.repository?.labels?.pageInfo
    while (li?.hasNextPage) {
      const page = await this.graphql(LABEL_PAGE, { owner, name, after: li.endCursor })
      labelPages.push(page)
      li = page.repository?.labels?.pageInfo
    }
    const prPages: J[] = []
    let pi = first.repository?.pullRequests?.pageInfo
    while (pi?.hasNextPage) {
      const page = await this.graphql(prPage(p), { owner, name, after: pi.endCursor })
      prPages.push(page)
      pi = page.repository?.pullRequests?.pageInfo
    }
    const state = parseRepo(repo, first, pages, labelPages, prPages, p)
    // Status from the project: what the rules read is its Status, and the
    // waiting-external issues are the ones it shows so (src/status.ts).
    const src = p?.events ? 'project' : 'labels'
    const statuses = (i: OpenIssue) => statusesIn(src, i)
    if (p?.events) {
      const waiting = state.issues
        .filter((i) => statuses(i).includes('status/waiting-external'))
        .map((i) => i.number)
      state.waiting =
        waiting.length > 0
          ? parseWaiting(repo, await this.graphql(waitingQuery(waiting, p), { owner, name }), p)
          : []
    }
    const wanted = verdicts
      ? verdictCandidates(state.issues, verdicts, statuses, (i) =>
          statusEventsIn(src, i, p?.cutoverAt),
        )
      : []
    if (wanted.length > 0) {
      const found = parseVerdicts(await this.graphql(verdictQuery(wanted), { owner, name }))
      for (const i of state.issues) {
        const v = found.get(i.number)
        if (v) i.verdict = v
      }
    }
    // What each blocked issue waits on, from its comments (2026-12-10: Rex
    // phase 2 sat blocked 16 hours after phase 1 merged).
    const blocked = state.issues.filter((i) => statuses(i).includes('status/blocked'))
    if (blocked.length > 0) {
      const data = await this.graphql(verdictQuery(blocked.map((i) => i.number)), { owner, name })
      const found = parseBlockers(data, repo)
      for (const i of blocked) {
        const b = found.get(i.number)
        if (b) i.blockers = b
      }
    }
    return state
  }

  async readIssue(repo: string, number: number): Promise<IssueDetail> {
    const [owner, name] = repo.split('/')
    return parseIssueDetail(
      repo,
      await this.graphql(issueQuery(this.project), { owner, name, n: number }),
      this.project,
    )
  }

  async readQueue(repo: string): Promise<Queue> {
    const [owner, name] = repo.split('/')
    const pages: J[] = []
    let after: string | null = null
    do {
      const page = await this.graphql(queueQuery(this.project), { owner, name, after })
      pages.push(page)
      const info = page.repository?.issues?.pageInfo
      after = info?.hasNextPage ? (info.endCursor as string) : null
    } while (after)
    return parseQueue(repo, pages, this.project)
  }

  async searchAll(query: string, q: string): Promise<J[]> {
    const nodes: J[] = []
    let after: string | null = null
    do {
      const page = await this.graphql(query, { q, after })
      nodes.push(...((page.search?.nodes ?? []) as J[]))
      const info = page.search?.pageInfo
      after = info?.hasNextPage ? (info.endCursor as string) : null
    } while (after)
    return nodes
  }

  async listLabels(repo: string): Promise<RepoLabel[]> {
    const out: RepoLabel[] = []
    for (let page = 1; ; page++) {
      const got = (await this.request(
        'GET',
        `/repos/${repo}/labels?per_page=100&page=${page}`,
      )) as unknown as J[]
      out.push(
        ...got.map((l) => ({
          name: l.name as string,
          color: String(l.color ?? '').toLowerCase(),
          description: (l.description as string | null) ?? '',
        })),
      )
      if (got.length < 100) return out
    }
  }

  async createLabel(repo: string, l: RepoLabel): Promise<void> {
    await this.request('POST', `/repos/${repo}/labels`, l)
  }

  async updateLabel(repo: string, l: RepoLabel): Promise<void> {
    await this.request('PATCH', `/repos/${repo}/labels/${encodeURIComponent(l.name)}`, {
      color: l.color,
      description: l.description,
    })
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

  async setMilestone(repo: string, number: number, milestone: number): Promise<void> {
    await this.request('PATCH', `/repos/${repo}/issues/${number}`, { milestone })
  }

  async addAssignee(repo: string, number: number, login: string): Promise<void> {
    await this.request('POST', `/repos/${repo}/issues/${number}/assignees`, { assignees: [login] })
  }

  async removeAssignee(repo: string, number: number, login: string): Promise<void> {
    await this.request('DELETE', `/repos/${repo}/issues/${number}/assignees`, {
      assignees: [login],
    })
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

  /** A GraphQL mutation, sent once (never retried, like any write). */
  private async mutate(query: string, variables: Record<string, unknown>): Promise<J> {
    const out = await this.send('POST', '/graphql', { query, variables })
    const errors = (out.errors ?? []) as J[]
    if (errors.length > 0 || !out.data)
      throw new Error(`GraphQL: ${errors.map((e) => e.message).join('; ') || 'no data'}`)
    return out.data
  }

  async projectStatusField(
    owner: string,
    number: number,
  ): Promise<{ projectId: string; fieldId: string; options: Record<string, string> }> {
    const d = await this.graphql(PROJECT_FIELD_QUERY, { owner, number })
    const proj = d.organization?.projectV2
    if (!proj?.id) throw new Error(`no project ${owner}#${number} the token can see`)
    const f = proj.field
    if (!f?.id || !Array.isArray(f.options))
      throw new Error(`project ${owner}#${number} has no single-select Status field`)
    const options: Record<string, string> = {}
    for (const o of f.options as J[]) options[o.name as string] = o.id as string
    return { projectId: proj.id as string, fieldId: f.id as string, options }
  }

  async listProjectItems(owner: string, number: number): Promise<ProjectItem[]> {
    const out: ProjectItem[] = []
    let after: string | null = null
    do {
      const d = await this.graphql(PROJECT_ITEMS_QUERY, { owner, number, after })
      const items = d.organization?.projectV2?.items
      for (const n of (items?.nodes ?? []) as J[]) {
        const c = n?.content
        if (!c || typeof c.number !== 'number') continue
        out.push({
          id: n.id as string,
          status: (n.fieldValueByName?.name as string | undefined) ?? '',
          repo: (c.repository?.nameWithOwner as string | undefined) ?? '',
          number: c.number as number,
          state: c.state as ProjectItem['state'],
        })
      }
      after = items?.pageInfo?.hasNextPage ? (items.pageInfo.endCursor as string) : null
    } while (after)
    return out
  }

  async itemStatus(
    repo: string,
    number: number,
    p: { owner: string; number: number },
  ): Promise<ItemStatus> {
    const [owner, name] = repo.split('/')
    const f = `labels(first:100){nodes{name}}${projectFields({ ...p, events: false })}`
    const d = await this.graphql(
      `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issueOrPullRequest(number:$n){... on Issue{${f}} ... on PullRequest{${f}}}}}`,
      { owner, name, n: number },
    )
    const n = d.repository?.issueOrPullRequest
    if (typeof n?.id !== 'string') throw new Error(`${repo}#${number}: no such issue or PR`)
    const { projectItemId, projectStatus } = parseProject(n, p)
    return {
      nodeId: n.id as string,
      labels: ((n.labels?.nodes ?? []) as J[]).map((l) => l.name as string),
      ...(projectItemId ? { itemId: projectItemId, status: projectStatus ?? '' } : {}),
    }
  }

  async contentId(repo: string, number: number): Promise<string> {
    const [owner, name] = repo.split('/')
    const d = await this.graphql(
      `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issueOrPullRequest(number:$n){... on Issue{id} ... on PullRequest{id}}}}`,
      { owner, name, n: number },
    )
    const id = d.repository?.issueOrPullRequest?.id
    if (typeof id !== 'string') throw new Error(`${repo}#${number}: no such issue or PR`)
    return id
  }

  async addProjectItem(projectId: string, contentId: string): Promise<string> {
    const d = await this.mutate(
      `mutation($p:ID!,$c:ID!){addProjectV2ItemById(input:{projectId:$p,contentId:$c}){item{id}}}`,
      { p: projectId, c: contentId },
    )
    const id = d.addProjectV2ItemById?.item?.id
    if (typeof id !== 'string') throw new Error('addProjectV2ItemById returned no item')
    return id
  }

  async setProjectItemStatus(
    projectId: string,
    itemId: string,
    fieldId: string,
    optionId: string,
  ): Promise<void> {
    await this.mutate(
      `mutation($p:ID!,$i:ID!,$f:ID!,$o:String!){updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i,fieldId:$f,value:{singleSelectOptionId:$o}}){projectV2Item{id}}}`,
      { p: projectId, i: itemId, f: fieldId, o: optionId },
    )
  }
}

/** The project's id and its Status field, with every option. */
export const PROJECT_FIELD_QUERY = `query($owner:String!,$number:Int!){organization(login:$owner){projectV2(number:$number){id
  field(name:"Status"){... on ProjectV2SingleSelectField{id options{id name}}}}}}`

/** A page of the project's items: each one's Status, and its issue's or PR's state. */
export const PROJECT_ITEMS_QUERY = `query($owner:String!,$number:Int!,$after:String){organization(login:$owner){projectV2(number:$number){
  items(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id
    fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}}
    content{... on Issue{number state repository{nameWithOwner}} ... on PullRequest{number state repository{nameWithOwner}}}}}}}}`
