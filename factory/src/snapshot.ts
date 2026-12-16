// The hour in the factory, for the Norm box (workers, long-lived.md: Norm's
// hourly update; owner, 2026-11-18). Markdown: what the owner did by hand,
// what the factory did on its own, and what the boxes are doing. Norm's
// skill (worker-skills/norm) reads this format: keep its headings and lines.
//
// Public repositories only, and no box addresses, secrets or other people's
// names: the output is joke material that may one day be public. Each item
// carries its GitHub URL: the project is open source, and a tweet may link it.
// Was scripts/hourly-snapshot (a jq program); the same output.
import type { Box } from './discobox.ts'
import type { ProjectRead } from './github.ts'
import { parseProject, projectFields } from './github.ts'
import { statusesIn } from './status.ts'
import { isArchived } from './world.ts'

export type SnapComment = { author: string; at: string; body: string }

/** An issue or PR from the search, in the fields the snapshot reads. */
export type SnapItem = {
  kind: 'Issue' | 'PullRequest'
  repo: string
  isPrivate: boolean
  number: number
  title: string
  body: string
  url: string
  state: string
  createdAt: string
  closedAt: string | null
  mergedAt: string | null
  author: string
  mergedBy: string
  labels: string[]
  /** Its item in the Factory project, when the project was read and it's in it. */
  projectItemId?: string
  /** Its Status there ('' for none), with projectItemId. */
  projectStatus?: string
  reviews: { author: string; state: string; at: string }[]
  comments: SnapComment[]
}

/**
 * The snapshot's search. With the Factory project read (status comes from
 * it: src/status.ts projectRead), each item's project items come too, so
 * "in review" is its project Status (docs/labels.md, Status in the Factory
 * project). Its Status changes aren't needed.
 */
export function snapshotQuery(p?: ProjectRead): string {
  const proj = p ? projectFields({ ...p, events: false }) : ''
  return `query($q:String!,$after:String){search(query:$q,type:ISSUE,first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{
  __typename
  ... on Issue{number title body url state createdAt closedAt author{login} repository{nameWithOwner isPrivate}
    labels(first:20){nodes{name}} comments(last:20){nodes{author{login} createdAt body}}${proj}}
  ... on PullRequest{number title body url state createdAt closedAt mergedAt isDraft author{login} mergedBy{login}
    repository{nameWithOwner isPrivate} labels(first:20){nodes{name}}
    reviews(last:10){nodes{author{login} state submittedAt}} comments(last:20){nodes{author{login} createdAt body}}${proj}}
}}}`
}

/** The search with no project fields: the labels are the status. */
export const SNAPSHOT_QUERY = snapshotQuery()

type J = Record<string, any> // raw GraphQL JSON

const login = (a: J | null | undefined): string => (a && typeof a.login === 'string' ? a.login : '')

/** The search's nodes as items; `p`, the project read, keeps each one's Status there. */
export function parseSnapItems(nodes: J[], p?: { owner: string; number: number }): SnapItem[] {
  return nodes
    .filter((n) => n && (n.__typename === 'Issue' || n.__typename === 'PullRequest'))
    .map((n) => {
      const { projectItemId, projectStatus } = parseProject(n, p)
      return {
        kind: n.__typename,
        repo: n.repository?.nameWithOwner ?? '',
        isPrivate: n.repository?.isPrivate !== false,
        number: n.number,
        title: n.title ?? '',
        body: n.body ?? '',
        url: n.url ?? '',
        state: n.state ?? '',
        createdAt: n.createdAt ?? '',
        closedAt: n.closedAt ?? null,
        mergedAt: n.mergedAt ?? null,
        author: login(n.author),
        mergedBy: login(n.mergedBy),
        labels: (n.labels?.nodes ?? []).map((l: J) => l.name as string),
        ...(projectItemId !== undefined
          ? { projectItemId, projectStatus: projectStatus ?? '' }
          : {}),
        reviews: (n.reviews?.nodes ?? []).map((r: J) => ({
          author: login(r.author),
          state: r.state,
          at: r.submittedAt,
        })),
        comments: (n.comments?.nodes ?? []).map((c: J) => ({
          author: login(c.author),
          at: c.createdAt,
          body: c.body ?? '',
        })),
      }
    })
}

const chars = (s: string): string[] => Array.from(s)

/**
 * What it is about: the body's first prose, without links, box addresses,
 * code, checklists or the Evidence section, cut to ~400 characters.
 */
export function gist(body: string): string {
  const g = (((body.split('\n## Evidence')[0] ?? '').split('\n```')[0] ?? '') as string)
    .replace(/<sub>.*?<\/sub>/g, '')
    .replace(/discobox:[^ )`]*/g, '')
    .replace(/https?:\/\/[^ )`]*/g, '')
    .replace(/sbx_[a-z0-9]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^ /, '')
  const c = chars(g)
  if (c.length === 0) return ''
  return `\n  > ${c.slice(0, 400).join('')}${c.length > 400 ? '…' : ''}`
}

/**
 * The merge-gate and merge-queue boxes comment with the owner's own
 * credential, as the owner: those are the factory's, not his.
 */
const machine = (body: string): boolean =>
  /^(\*\*Merge gate\*\*|Merge gate|Merge queue|Merged by the merge queue)/.test(body)

const ref = (i: SnapItem): string => `${i.repo.split('/').pop()}#${i.number}`
const kind = (i: SnapItem): string => {
  const t = i.labels.filter((l) => l.startsWith('type/')).map((l) => l.slice('type/'.length))
  return t.length > 0 ? ` [${t.join(',')}]` : ''
}
const line = (i: SnapItem): string => `- ${ref(i)}${kind(i)} ${i.title} <${i.url}>${gist(i.body)}`

/** A box as the snapshot shows it: no id, no address. */
export type SnapBox = { job: string; repo: string; issue: string; state: string; status: string }

const STATE_TAGS = ['ready', 'blocked', 'needs-input', 'working']

export function snapBoxes(boxes: Box[]): SnapBox[] {
  return boxes
    .filter((b) => !isArchived(b))
    .map((b) => ({
      job: b.tags.job || 'adhoc',
      repo: (b.tags.repo ?? '').split('/').pop() ?? '',
      issue: b.tags.issue ?? '',
      state: b.state,
      status: Object.keys(b.tags)
        .filter((k) => STATE_TAGS.includes(k))
        .join(','),
    }))
}

export function renderSnapshot(opts: {
  items: SnapItem[]
  boxes: SnapBox[]
  since: string
  now: string
  owner: string
  /** Where status is read from (src/status.ts statusSource); labels by default. */
  source?: 'labels' | 'project'
}): string {
  const { since, now, owner } = opts
  const source = opts.source ?? 'labels'
  const inwin = (t: string | null | undefined): boolean => t != null && t >= since
  const all = opts.items.filter((i) => !i.isPrivate)
  const isPr = (i: SnapItem) => i.kind === 'PullRequest'
  const out: string[] = []
  const section = (title: string, list: SnapItem[]): string[] =>
    list.length > 0 ? [title, ...list.map(line)] : []

  out.push(`# The factory, ${since} to ${now}\n`)
  out.push(`## What the owner (${owner}) did by hand\n`)
  const byHand = [
    ...section(
      'Merged by hand:',
      all.filter(
        (i) =>
          isPr(i) &&
          inwin(i.mergedAt) &&
          i.mergedBy === owner &&
          !i.labels.includes('auto-merged') &&
          !i.labels.includes('queue-merged'),
      ),
    ),
    ...section(
      'Approved (the merge queue then merges them):',
      all.filter(
        (i) =>
          isPr(i) &&
          i.reviews.some((r) => r.author === owner && r.state === 'APPROVED' && inwin(r.at)),
      ),
    ),
    ...section(
      'Opened:',
      all.filter((i) => i.author === owner && inwin(i.createdAt)),
    ),
    ...section(
      'Commented on:',
      all.filter((i) =>
        i.comments.some((c) => c.author === owner && inwin(c.at) && !machine(c.body)),
      ),
    ),
  ]
  out.push(...(byHand.length > 0 ? byHand : ['Nothing by hand this hour.']))
  out.push('')
  out.push('## What the factory (the bot and its boxes) did on its own\n')
  out.push(
    ...section(
      'Auto-merged by the merge gate:',
      all.filter((i) => isPr(i) && inwin(i.mergedAt) && i.labels.includes('auto-merged')),
    ),
    ...section(
      'Merged by the merge queue (after the owner approved):',
      all.filter((i) => isPr(i) && inwin(i.mergedAt) && i.labels.includes('queue-merged')),
    ),
    ...section(
      'PRs opened:',
      all.filter((i) => isPr(i) && i.author !== owner && inwin(i.createdAt)),
    ),
    ...section(
      'Issues filed:',
      all.filter((i) => !isPr(i) && i.author !== owner && inwin(i.createdAt)),
    ),
    ...section(
      'Issues closed:',
      all.filter((i) => !isPr(i) && inwin(i.closedAt)),
    ),
    ...section(
      'Waiting on the owner to review and merge (In review):',
      all.filter(
        (i) => isPr(i) && i.state === 'OPEN' && statusesIn(source, i).includes('status/in-review'),
      ),
    ),
  )
  out.push('')
  out.push('## The boxes right now\n')
  const boxes = opts.boxes
  const running = (l: SnapBox[]) => l.filter((b) => b.state === 'running').length
  out.push(`${boxes.length} boxes, ${running(boxes)} running.`)
  const jobs = [...new Set(boxes.map((b) => b.job))].sort()
  for (const j of jobs) {
    const g = boxes.filter((b) => b.job === j)
    out.push(`- ${j}: ${g.length} (${running(g)} running)`)
  }
  const stuck = boxes.filter((b) => /needs-input|blocked/.test(b.status))
  if (stuck.length > 0) {
    out.push('\nStuck waiting on someone:')
    for (const b of stuck)
      out.push(`- ${b.job} ${b.repo}${b.issue !== '' ? `#${b.issue}` : ''}: ${b.status}`)
  }
  return `${out.join('\n')}\n`
}
