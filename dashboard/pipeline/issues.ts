// issues.ts: the issues waiting on the owner, everywhere: open, labelled
// status/needs-decision or status/needs-input (or waiting on someone outside,
// status/waiting-external), with no linked PR. One GraphQL
// search (a few points of GraphQL's own allowance) writes <data>/issues.json.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATA_DIR, REPO_QUALIFIERS } from '../app/config.ts'

// Waiting on the owner (needs-decision / needs-input), or on someone outside
// (waiting-external); label:a,b,c is an OR.
export const ISSUE_QUERY = `${REPO_QUALIFIERS} is:issue is:open label:status/needs-decision,status/needs-input,status/waiting-external -linked:pr`
const query = readFileSync(new URL('issues.graphql', import.meta.url), 'utf8')
const out: any[] = []
let after: string | null = null
for (let page = 0; page < 10; page++) {
  const args = ['api', 'graphql', '-f', `query=${query}`, '-f', `q=${ISSUE_QUERY}`]
  if (after) args.push('-f', `after=${after}`)
  const res = JSON.parse(execFileSync('gh', args, { maxBuffer: 64 << 20 }).toString())
  const s = res.data.search
  for (const n of s.nodes) {
    if (!n?.number) continue
    out.push({
      repo: n.repository.nameWithOwner,
      number: n.number,
      title: n.title,
      url: n.url,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
      author: n.author?.login ?? 'ghost',
      body: n.body ?? '',
      labels: n.labels.nodes.map((l: any) => ({ name: l.name, color: l.color })),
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
        })),
    })
  }
  if (!s.pageInfo.hasNextPage) break
  after = s.pageInfo.endCursor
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
