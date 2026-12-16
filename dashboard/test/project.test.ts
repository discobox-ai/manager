// Status from the Factory project (app/project.ts): read once per sync and
// laid over each item's labels, so the pages' status/* checks read the
// project's Status. This file runs with a manager.yaml whose project is the
// source of status, whatever the real one says today.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'

const yaml = readFileSync(new URL('../../manager.yaml', import.meta.url), 'utf8')
  .replace(/statusWrite: \w+/, 'statusWrite: true')
  .replace(/statusSource: \w+/, 'statusSource: project')
const yamlPath = join(process.env.DASHBOARD_DATA_DIR!, 'manager.yaml')
writeFileSync(yamlPath, yaml)
process.env.DASHBOARD_MANAGER_YAML = yamlPath

const { DATA_DIR, PROJECT } = await import('../app/config.ts')
const project = await import('../app/project.ts')
const data = await import('../app/data.ts')
const { status } = await import('./fixtures.ts')
const { fetchProjectStatuses, projectLabelEvent, withProjectStatus, withProjectStatusColored } =
  project

const REPO = 'discobox-ai/discobox'
const entry = (s: string, at = '2026-12-16T10:00:00Z') => ({
  kind: 'Issue' as const,
  id: 'I_1',
  status: s,
  at,
})

describe('withProjectStatus', () => {
  it("replaces the status labels with the one the project's Status is", () =>
    assert.deepEqual(withProjectStatus(['type/bug', 'status/triaged'], entry('Ready')), [
      'type/bug',
      'status/ready',
    ]))
  it('maps every option one to one', () => {
    const pairs: [string, string][] = [
      ['Triaged', 'status/triaged'],
      ['Ready', 'status/ready'],
      ['In progress', 'status/in-progress'],
      ['In review', 'status/in-review'],
      ['Needs input', 'status/needs-input'],
      ['Needs decision', 'status/needs-decision'],
      ['Waiting external', 'status/waiting-external'],
      ['Blocked', 'status/blocked'],
      ['Paused', 'status/paused'],
    ]
    for (const [opt, label] of pairs) assert.deepEqual(withProjectStatus([], entry(opt)), [label])
  })
  it('New, Done and no Status are no status label', () => {
    for (const s of ['New', 'Done', ''])
      assert.deepEqual(withProjectStatus(['status/in-review', 'area/x'], entry(s)), ['area/x'])
  })
  it('an item not in the project keeps its labels', () =>
    assert.deepEqual(withProjectStatus(['status/blocked'], undefined), ['status/blocked']))
  it('keeps a status label colour it had, and gives a new one a neutral one', () =>
    assert.deepEqual(
      withProjectStatusColored(
        [
          { name: 'status/needs-input', color: 'aaa' },
          { name: 'priority/high', color: 'bbb' },
        ],
        entry('Needs decision'),
      ),
      [
        { name: 'priority/high', color: 'bbb' },
        { name: 'status/needs-decision', color: 'ededed' },
      ],
    ))
})

describe('projectLabelEvent', () => {
  it("is the Status's label and when it was set", () =>
    assert.deepEqual(projectLabelEvent(entry('Blocked', '2026-12-16T09:00:00Z')), {
      label: 'status/blocked',
      at: '2026-12-16T09:00:00Z',
    }))
  it('is nothing for New or with no time', () => {
    assert.equal(projectLabelEvent(entry('New')), undefined)
    assert.equal(projectLabelEvent({ kind: 'Issue', id: 'x', status: 'Ready' }), undefined)
  })
})

describe('fetchProjectStatuses', () => {
  const node = (n: number, s: string | null, state = 'OPEN', kind = 'Issue') => ({
    fieldValueByName: s ? { name: s, updatedAt: '2026-12-16T00:00:00Z' } : null,
    content: {
      __typename: kind,
      id: `N${n}`,
      number: n,
      state,
      repository: { nameWithOwner: REPO },
    },
  })
  it('reads every page, keeps open issues and PRs, and passes the project', () => {
    const calls: Record<string, unknown>[] = []
    const pages = [
      { nodes: [node(1, 'Ready'), node(2, null, 'CLOSED')], hasNextPage: true },
      { nodes: [node(3, null, 'OPEN', 'PullRequest'), { content: null }], hasNextPage: false },
    ]
    const got = fetchProjectStatuses({ owner: 'discobox-ai', number: 5 }, (q, vars) => {
      calls.push(vars)
      const p = pages[calls.length - 1]!
      return {
        organization: {
          projectV2: {
            items: {
              nodes: p.nodes,
              pageInfo: { hasNextPage: p.hasNextPage, endCursor: `c${calls.length}` },
            },
          },
        },
      }
    })
    assert.deepEqual(calls, [
      { owner: 'discobox-ai', number: '5' },
      { owner: 'discobox-ai', number: '5', after: 'c1' },
    ])
    assert.deepEqual(got, {
      [`${REPO}#1`]: { kind: 'Issue', id: 'N1', status: 'Ready', at: '2026-12-16T00:00:00Z' },
      [`${REPO}#3`]: { kind: 'PullRequest', id: 'N3', status: '' },
    })
  })
  it('throws when the project is not readable, rather than read every item as missing', () =>
    assert.throws(() =>
      fetchProjectStatuses({ owner: 'o', number: 5 }, () => ({ organization: null })),
    ))
})

describe('the pages, with the project as the source', () => {
  const repoDir = join(DATA_DIR, REPO)
  mkdirSync(repoDir, { recursive: true })
  const writeProject = (items: Record<string, unknown>) =>
    writeFileSync(join(DATA_DIR, 'project.json'), JSON.stringify({ items }))
  const collected = (n: number, labels: string[], issueLabels: string[]) =>
    writeFileSync(
      join(repoDir, `${n}.collected.json`),
      JSON.stringify({
        repo: REPO,
        number: n,
        url: '',
        title: 't',
        body: '',
        author: 'a',
        state: 'open',
        draft: false,
        baseRef: 'main',
        headSha: 'h',
        additions: 0,
        deletions: 0,
        createdAt: '2026-12-01T00:00:00Z',
        commits: [],
        files: [],
        status: status({ labels }),
        issue: { number: 900 + n, labels: issueLabels },
      }),
    )

  it('reads the project from manager.yaml', () =>
    assert.deepEqual(PROJECT, { owner: 'discobox-ai', number: 5 }))

  it('is ready to merge when the project puts its issue In review, whatever the labels say', () => {
    collected(1, [], ['status/in-progress'])
    writeProject({ [`${REPO}#901`]: entry('In review') })
    const r = data.loadReport(REPO, 1)!
    assert.deepEqual(r.issue?.labels, ['status/in-review'])
    assert.equal(data.readiness(r).ready, true)
  })
  it('is not in review when the project moved it on, though the label is still there', () => {
    collected(2, ['status/in-review'], [])
    writeProject({ [`${REPO}#2`]: { ...entry('Blocked'), kind: 'PullRequest' } })
    const r = data.loadReport(REPO, 2)!
    assert.equal(data.readiness(r).why, 'not in review')
    assert.equal(data.prBlocked(r), true)
  })
  it('falls back to the labels for an item not in the project', () => {
    collected(3, ['status/in-review'], [])
    writeProject({})
    assert.equal(data.readiness(data.loadReport(REPO, 3)!).ready, true)
  })
  it("reads a waiting issue's need from the project", () => {
    writeFileSync(
      join(DATA_DIR, 'issues.json'),
      JSON.stringify({
        issues: [
          {
            repo: REPO,
            number: 4,
            title: 'q',
            url: '',
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
            author: 'a',
            body: '',
            labels: [{ name: 'status/needs-input', color: 'c' }],
            comments: [],
            timeline: [],
          },
        ],
      }),
    )
    writeProject({ [`${REPO}#4`]: entry('Needs decision') })
    assert.deepEqual(data.issueNeeds(data.loadIssue(REPO, 4)!), ['decision'])
  })
})
