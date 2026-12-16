// issues.ts: the issues waiting on the owner, everywhere: open,
// status/needs-decision or status/needs-input (or waiting on someone outside,
// status/waiting-external), with no linked PR. Writes <data>/issues.json.
//
// While the Factory project is the source of status (app/project.ts), the
// project's open items are read first:
// its Needs decision, Needs input and Waiting external issues are read by id,
// and the label search still runs for issues not in the project, which keep
// their labels. Every issue's labels are stored with its project Status laid
// over them. A few points of GraphQL's own allowance a run.
import { readFileSync } from 'node:fs'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATA_DIR, PROJECT, REPO_QUALIFIERS, REPOS } from '../app/config.ts'
import {
  fetchProjectStatuses,
  ghGraphQL,
  projectKey,
  projectLabelEvent,
  withProjectStatusColored,
  type ProjectStatuses,
} from '../app/project.ts'

// Waiting on the owner (needs-decision / needs-input), or on someone outside
// (waiting-external); label:a,b,c is an OR.
export const WAITING = ['status/needs-decision', 'status/needs-input', 'status/waiting-external']
export const ISSUE_QUERY = `${REPO_QUALIFIERS} is:issue is:open label:${WAITING.join(',')} -linked:pr`
const query = readFileSync(new URL('issues.graphql', import.meta.url), 'utf8')
const project: ProjectStatuses | null = PROJECT ? fetchProjectStatuses(PROJECT) : null

const found: any[] = []
let after: string | null = null
for (let page = 0; page < 10; page++) {
  const vars: Record<string, string> = { operationName: 'Search', q: ISSUE_QUERY }
  if (after) vars.after = after
  const s = ghGraphQL(query, vars).search
  found.push(...s.nodes)
  if (!s.pageInfo.hasNextPage) break
  after = s.pageInfo.endCursor
}
// The issues the project says wait, that the label search didn't find.
const have = new Set(found.filter((n) => n?.number).map((n) => n.id))
const ids = Object.entries(project ?? {})
  .filter(
    ([k, e]) =>
      e.kind === 'Issue' &&
      !have.has(e.id) &&
      REPOS.includes(k.slice(0, k.lastIndexOf('#'))) &&
      withProjectStatusColored([], e).some((l) => WAITING.includes(l.name)),
  )
  .map(([, e]) => e.id)
for (let i = 0; i < ids.length; i += 50)
  found.push(
    ...ghGraphQL(query, { operationName: 'Nodes', ids: ids.slice(i, i + 50) }).nodes.filter(
      (n: any) => n?.state === 'OPEN' && n.closedByPullRequestsReferences?.totalCount === 0,
    ),
  )

const out: any[] = []
for (const n of found) {
  if (!n?.number) continue
  const repo = n.repository.nameWithOwner
  const entry = project?.[projectKey(repo, n.number)]
  const labels = withProjectStatusColored(
    n.labels.nodes.map((l: any) => ({ name: l.name, color: l.color })),
    entry,
  )
  // Waiting by its project Status, or by its labels when it isn't in the project.
  if (!labels.some((l) => WAITING.includes(l.name))) continue
  const moved = projectLabelEvent(entry)
  out.push({
    repo,
    number: n.number,
    title: n.title,
    url: n.url,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    author: n.author?.login ?? 'ghost',
    body: n.body ?? '',
    labels,
    comments: n.comments.nodes.map((c: any) => ({
      author: c.author?.login ?? 'ghost',
      body: c.body ?? '',
      createdAt: c.createdAt,
    })),
    timeline: n.timelineItems.nodes
      .filter((t: any) => t.createdAt)
      .map((t: any) => ({
        kind: t.__typename,
        at: t.createdAt,
        actor: t.actor?.login ?? null,
        ...(t.label ? { label: t.label.name, color: t.label.color } : {}),
        ...(t.__typename === 'RenamedTitleEvent'
          ? { from: t.previousTitle, to: t.currentTitle }
          : {}),
        ...(t.source?.number
          ? {
              ref: {
                kind: t.source.__typename,
                number: t.source.number,
                title: t.source.title,
                url: t.source.url,
              },
            }
          : {}),
      }))
      // Its move to the Status it's at, as the label event it stands for.
      .concat(
        moved
          ? [
              {
                kind: 'ProjectV2ItemStatusChangedEvent',
                at: moved.at,
                actor: null,
                label: moved.label,
                color: 'ededed',
              },
            ]
          : [],
      )
      .sort((a: any, b: any) => a.at.localeCompare(b.at)),
  })
}
mkdirSync(DATA_DIR, { recursive: true })
const dest = join(DATA_DIR, 'issues.json')
writeFileSync(
  dest + '.tmp',
  JSON.stringify(
    { collectedAt: new Date().toISOString(), query: ISSUE_QUERY, issues: out },
    null,
    1,
  ),
)
renameSync(dest + '.tmp', dest)
console.log(`collected ${out.length} issues needing input or a decision`)
