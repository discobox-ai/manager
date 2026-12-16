// An issue's or PR's status from the Factory project (manager docs/labels.md,
// Status in the Factory project). While manager.yaml `github.project` says
// `statusSource: project`, the project's Status field is the truth, not the
// status/* labels; the dashboard reads it the way factory/src/status.ts does.
//
// The pages and the pipeline all reason in status/* label names. So the
// project's Status is read once per sync (every open item, a few GraphQL
// pages: pipeline/project.ts writes <data>/project.json) and laid over each
// item's labels: its status labels go, and the one label its Status is takes
// their place (none for New or Done). An item not in the project keeps its
// labels, as the factory reads it until its project-sync rule adds it.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { labelOfStatus, statusesIn } from '../../factory/src/status.ts'
import { DATA_DIR, PROJECT } from './config.ts'

/** One open item of the project: its Status ('' for none) and when it was set. */
export type ProjectEntry = {
  kind: 'Issue' | 'PullRequest'
  /** The issue's or PR's node id. */
  id: string
  status: string
  /** When the Status was last set; absent with no Status. */
  at?: string
}
/** The project's open items by `owner/repo#n`. */
export type ProjectStatuses = Record<string, ProjectEntry>

export const projectKey = (repo: string, n: number) => `${repo}#${n}`

const ITEMS = `query($owner: String!, $number: Int!, $after: String) {
  organization(login: $owner) {
    projectV2(number: $number) {
      items(first: 100, after: $after, query: "is:open") {
        pageInfo { hasNextPage endCursor }
        nodes {
          fieldValueByName(name: "Status") {
            ... on ProjectV2ItemFieldSingleSelectValue { name updatedAt }
          }
          content {
            __typename
            ... on Issue { id number state repository { nameWithOwner } }
            ... on PullRequest { id number state repository { nameWithOwner } }
          }
        }
      }
    }
  }
}`

/** A GraphQL query through `gh`, swapped in tests. A string[] variable is sent as a list. */
export type GraphQL = (query: string, vars: Record<string, string | string[]>) => any
export const ghGraphQL: GraphQL = (query, vars) => {
  const args = ['api', 'graphql', '-f', `query=${query}`]
  for (const [k, v] of Object.entries(vars))
    if (Array.isArray(v)) for (const x of v) args.push('-f', `${k}[]=${x}`)
    else args.push(k === 'number' ? '-F' : '-f', `${k}=${v}`)
  return JSON.parse(execFileSync('gh', args, { maxBuffer: 64 << 20 }).toString()).data
}

/**
 * Every open issue and PR in the project with its Status, page by page. A
 * page that fails throws: half a list would read as items missing from the
 * project, and those fall back to their labels.
 */
export function fetchProjectStatuses(
  p: { owner: string; number: number },
  gql: GraphQL = ghGraphQL,
): ProjectStatuses {
  const out: ProjectStatuses = {}
  let after = ''
  for (let page = 0; page < 50; page++) {
    const vars: Record<string, string> = { owner: p.owner, number: String(p.number) }
    if (after) vars.after = after
    const items = gql(ITEMS, vars)?.organization?.projectV2?.items
    if (!items) throw new Error(`project ${p.owner}#${p.number} not readable`)
    for (const n of items.nodes ?? []) {
      const c = n?.content
      if (!c?.number || c.state !== 'OPEN') continue
      const v = n.fieldValueByName
      out[projectKey(c.repository.nameWithOwner, c.number)] = {
        kind: c.__typename,
        id: c.id,
        status: v?.name ?? '',
        ...(v?.updatedAt ? { at: v.updatedAt } : {}),
      }
    }
    if (!items.pageInfo.hasNextPage) return out
    after = items.pageInfo.endCursor
  }
  return out
}

export const projectFile = () => join(DATA_DIR, 'project.json')

let cache: { stamp: string; value: ProjectStatuses } | null = null
/**
 * The project's statuses as the last sync read them; null when the labels
 * are the source (manager.yaml), or nothing has been read yet.
 */
export function projectStatuses(): ProjectStatuses | null {
  if (!PROJECT) return null
  const f = projectFile()
  if (!existsSync(f)) return null
  try {
    const st = statSync(f)
    const stamp = `${st.mtimeMs}:${st.size}`
    if (cache?.stamp !== stamp)
      cache = { stamp, value: JSON.parse(readFileSync(f, 'utf8')).items as ProjectStatuses }
    return cache.value
  } catch {
    return null // being written
  }
}

/**
 * The labels with the item's project Status laid over them: its status/*
 * labels replaced by the one its Status is (none for New or Done). Not in the
 * project (or no project read): the labels as they are.
 */
export function withProjectStatus(labels: string[], entry: ProjectEntry | undefined): string[] {
  if (!entry) return labels
  return [
    ...labels.filter((l) => !l.startsWith('status/')),
    ...statusesIn('project', {
      labels,
      projectStatus: entry.status,
      projectItemId: '',
    }),
  ]
}

/** withProjectStatus for labels with colours: a status label it adds keeps the colour it had, if it had one. */
export function withProjectStatusColored(
  labels: { name: string; color: string }[],
  entry: ProjectEntry | undefined,
): { name: string; color: string }[] {
  if (!entry) return labels
  const color = new Map(labels.map((l) => [l.name, l.color]))
  return withProjectStatus(
    labels.map((l) => l.name),
    entry,
  ).map((name) => ({ name, color: color.get(name) ?? STATUS_COLOR }))
}
const STATUS_COLOR = 'ededed'

/** The status label the item's project Status is, and when it was set: a label event for it. */
export function projectLabelEvent(
  entry: ProjectEntry | undefined,
): { label: string; at: string } | undefined {
  const label = labelOfStatus(entry?.status)
  return label && entry?.at ? { label, at: entry.at } : undefined
}

/** Labels laid over with the last-read project, for one item. */
export function currentLabels(labels: string[], repo: string, n: number): string[] {
  return withProjectStatus(labels, projectStatuses()?.[projectKey(repo, n)])
}
