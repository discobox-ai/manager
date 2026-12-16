// statusboard.ts: every open issue and open PR across the repositories in
// manager.yaml, with what the pipeline page (app/statusboard.ts) buckets them
// by: labels, assignees, when each status label went on, the newest blocking
// comment, and for a PR its draft state, merge state, CI rollup at its head,
// approvals and the bot's Process check and Merge score comments. Writes
// <data>/statusboard.json.
//
// GraphQL only, a page of 50 at a time, with small nested lists, so one run
// costs a few dozen points of the bot's GraphQL allowance. The server runs it
// at most every 10 minutes, and only when the page is viewed.
//
// While the Factory project is the source of status (app/project.ts), its
// open items are read too, once, and each item's labels are stored with its
// project Status laid over them, and when it moved there as a label event
// (what statusSince reads). An item not in the project keeps its labels.
import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { BOTS, DATA_DIR, PROJECT, REPOS } from '../app/config.ts'
import {
  fetchProjectStatuses,
  projectKey,
  projectLabelEvent,
  withProjectStatus,
  type ProjectStatuses,
} from '../app/project.ts'
import type { BoardData, BoardIssue, BoardPr } from '../app/statusboard.ts'
import { loadConfig, owners } from '../../factory/src/config.ts'

function gh(query: string, vars: Record<string, string>): any {
  const args = ['api', 'graphql', '-f', `query=${query}`]
  for (const [k, v] of Object.entries(vars)) args.push('-f', `${k}=${v}`)
  return JSON.parse(execFileSync('gh', args, { maxBuffer: 64 << 20 }).toString()).data
}

const ISSUES = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: 50, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url createdAt updatedAt
        author { login }
        assignees(first: 5) { nodes { login } }
        labels(first: 20) { nodes { name } }
        timelineItems(last: 8, itemTypes: [LABELED_EVENT]) {
          nodes { ... on LabeledEvent { createdAt label { name } } }
        }
        comments(last: 4) { nodes { author { login } createdAt body } }
      }
    }
  }
}`

const PRS = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 30, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url createdAt updatedAt isDraft mergeable body headRefOid
        author { login }
        assignees(first: 5) { nodes { login } }
        labels(first: 20) { nodes { name } }
        closingIssuesReferences(first: 5) { nodes { number } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        latestReviews(first: 10) { nodes { author { login } state commit { oid } } }
        comments(last: 15) { nodes { author { login } createdAt body } }
      }
    }
  }
}`

// The last words of a comment are what the page needs: its first line names
// the check and the head, and a blocking comment names its blockers there.
const clip = (s: string) => (s.length > 600 ? s.slice(0, 600) : s)

function pages(query: string, owner: string, name: string, key: string): any[] {
  const out: any[] = []
  let after = ''
  for (let page = 0; page < 20; page++) {
    const r = gh(query, after ? { owner, name, after } : { owner, name }).repository?.[key]
    if (!r) break
    out.push(...r.nodes.filter((n: any) => n?.number))
    if (!r.pageInfo.hasNextPage) break
    after = r.pageInfo.endCursor
  }
  return out
}

const project: ProjectStatuses | null = PROJECT ? fetchProjectStatuses(PROJECT) : null
const entry = (repo: string, n: number) => project?.[projectKey(repo, n)]

const issues: BoardIssue[] = []
const prs: BoardPr[] = []
for (const repo of REPOS) {
  const [owner, name] = repo.split('/') as [string, string]
  for (const n of pages(ISSUES, owner, name, 'issues'))
    issues.push({
      repo,
      number: n.number,
      title: n.title,
      url: n.url,
      author: n.author?.login ?? 'ghost',
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
      assignees: n.assignees.nodes.map((a: any) => a.login),
      labels: withProjectStatus(
        n.labels.nodes.map((l: any) => l.name),
        entry(repo, n.number),
      ),
      labelled: [
        ...n.timelineItems.nodes
          .filter((e: any) => e?.label?.name)
          .map((e: any) => ({ label: e.label.name, at: e.createdAt })),
        ...[projectLabelEvent(entry(repo, n.number))].filter((e) => e !== undefined),
      ].sort((a, b) => a.at.localeCompare(b.at)),
      comments: n.comments.nodes.map((c: any) => ({
        author: c.author?.login ?? 'ghost',
        at: c.createdAt,
        body: clip(c.body ?? ''),
      })),
    })
  for (const n of pages(PRS, owner, name, 'pullRequests'))
    prs.push({
      repo,
      number: n.number,
      title: n.title,
      url: n.url,
      author: n.author?.login ?? 'ghost',
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
      draft: n.isDraft,
      mergeable: n.mergeable,
      head: n.headRefOid,
      body: clip(n.body ?? ''),
      assignees: n.assignees.nodes.map((a: any) => a.login),
      labels: withProjectStatus(
        n.labels.nodes.map((l: any) => l.name),
        entry(repo, n.number),
      ),
      closes: n.closingIssuesReferences.nodes.map((i: any) => i.number),
      ci: n.commits.nodes[0]?.commit?.statusCheckRollup?.state ?? null,
      approvals: n.latestReviews.nodes
        .filter((r: any) => r.state === 'APPROVED')
        .map((r: any) => ({ by: r.author?.login ?? 'ghost', at: r.commit?.oid ?? '' })),
      comments: n.comments.nodes
        .filter(
          (c: any) =>
            BOTS.includes(c.author?.login) || /^\*\*(Process check|Merge score)/.test(c.body ?? ''),
        )
        .map((c: any) => ({
          author: c.author?.login ?? 'ghost',
          at: c.createdAt,
          body: clip(c.body ?? ''),
        })),
    })
}

const config = process.env.DASHBOARD_MANAGER_YAML
  ? loadConfig(process.env.DASHBOARD_MANAGER_YAML)
  : loadConfig()
const out: BoardData = {
  collectedAt: new Date().toISOString(),
  repos: REPOS,
  owners: owners(config),
  bot: BOTS,
  issues,
  prs,
}
mkdirSync(DATA_DIR, { recursive: true })
const dest = join(DATA_DIR, 'statusboard.json')
writeFileSync(dest + '.tmp', JSON.stringify(out))
renameSync(dest + '.tmp', dest)
console.log(`statusboard: ${issues.length} open issues, ${prs.length} open PRs`)
