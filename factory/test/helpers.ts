// Builders and fakes for the tests: a world from the fixtures, or one built
// up a piece at a time, and a GitHub and a discobox that record calls.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from '../src/config.ts'
import { parseConfig } from '../src/config.ts'
import type { Box, Discobox } from '../src/discobox.ts'
import { parseBoxes } from '../src/discobox.ts'
import type {
  GitHub,
  IssueDetail,
  OpenIssue,
  OpenPr,
  RepoState,
  WaitingIssue,
} from '../src/github.ts'
import type { LaunchFacts } from '../src/launch.ts'
import { parseRepo } from '../src/github.ts'
import { MemoryWakeLog } from '../src/state.ts'
import type { World } from '../src/world.ts'

export const fixtures = join(import.meta.dirname, 'fixtures')
export const readFixture = (name: string): string => readFileSync(join(fixtures, name), 'utf8')

export const config = (over: (c: Config) => void = () => {}): Config => {
  const c = parseConfig(readFixture('manager.yaml'))
  over(c)
  return c
}

export const fixtureBoxes = (): Box[] => parseBoxes(readFixture('ls.json'))

export const fixtureRepo = (name: string, file: string): RepoState =>
  parseRepo(name, (JSON.parse(readFixture(file)) as { data: Record<string, unknown> }).data)

export const APP = 'example-org/app'
export const BOT = 'the-bot'
export const OWNER = 'the-owner'

/**
 * An issue an assignee made ready: the sponsor the intake rule needs
 * (src/sponsor.ts; owner, 2026-12-11).
 */
export const SPONSORED = {
  assignees: ['a-dev'],
  labelEvents: [{ label: 'status/ready', at: '2026-11-20T00:00:00Z', by: 'a-dev' }],
}
export const NOW = new Date('2026-11-29T12:00:00Z')

let seq = 0

export function box(tags: Record<string, string>, over: Partial<Box> = {}): Box {
  seq++
  return {
    id: `sbx_test${String(seq).padStart(8, '0')}`,
    name: '',
    state: 'stopped',
    display: 'stopped',
    agent: 'done',
    since: '',
    tags: { repo: APP, ...tags },
    pool: '',
    createdBy: 'sbx_testmanager000',
    createdAt: '2026-11-28T00:00:00Z',
    ...over,
  }
}

export function pr(over: Partial<OpenPr> = {}): OpenPr {
  return {
    state: 'OPEN',
    repo: APP,
    number: 100,
    title: 'a PR',
    author: BOT,
    body: '',
    isDraft: false,
    headOid: '1234567890abcdef1234567890abcdef12345678',
    headCommittedAt: '2026-11-29T08:00:00Z',
    baseRef: 'main',
    mergeable: 'MERGEABLE',
    changedFiles: 2,
    files: ['src/a.go', 'src/a_test.go'],
    labels: [],
    comments: [],
    ci: 'SUCCESS',
    updatedAt: '2026-11-29T08:00:00Z',
    closes: [],
    labelEvents: [],
    reviews: {},
    milestone: null,
    assignees: [],
    ...over,
  }
}

export const processCheck = (p: OpenPr, author = BOT) => ({
  author,
  at: '2026-11-29T08:30:00Z',
  body: `**Process check** at \`${p.headOid.slice(0, 7)}\`: everything holds.`,
})

/** A pr-review box's Merge score for the PR's head (owner, 2026-12-09: in review at 90+). */
export const review = (p: OpenPr, score = 95, author = BOT) => ({
  author,
  at: '2026-11-29T09:00:00Z',
  body: `**Merge score** at \`${p.headOid.slice(0, 7)}\`: **${score}/100 · Merge as is** (concern: none)`,
})

export function issue(over: Partial<OpenIssue> = {}): OpenIssue {
  return {
    repo: APP,
    number: 1,
    title: 'an issue',
    author: OWNER,
    labels: [],
    comments: [],
    labelEvents: [],
    ...over,
  }
}

export function repoState(over: Partial<RepoState> = {}): RepoState {
  return {
    name: APP,
    labels: [],
    noCI: false,
    baseHead: 'base000',
    prs: [],
    issues: [],
    lookups: new Map(),
    waiting: [],
    truncated: [],
    ...over,
  }
}

export function waiting(over: Partial<WaitingIssue> = {}): WaitingIssue {
  return { repo: APP, number: 40, author: 'a-reporter', labelEvents: [], comments: [], ...over }
}

export function world(over: Partial<World> & { repo?: Partial<RepoState> } = {}): World {
  const { repo, ...rest } = over
  return {
    config: config(),
    now: NOW,
    boxes: [],
    repos: new Map([[APP, repoState(repo)]]),
    unread: new Map(),
    wakes: new MemoryWakeLog(),
    parked: new Set(),
    ...rest,
  }
}

export type Call = [string, ...unknown[]]

export class FakeGitHub implements GitHub {
  readonly calls: Call[] = []
  private readonly repos: Map<string, RepoState>
  private readonly failOn: string[]
  constructor(repos: Map<string, RepoState> = new Map(), failOn: string[] = []) {
    this.repos = repos
    this.failOn = failOn
  }
  private rec(...c: Call): Promise<void> {
    this.calls.push(c)
    return this.failOn.includes(c[0])
      ? Promise.reject(new Error(`${c[0]} refused (403)`))
      : Promise.resolve()
  }
  readRepo(repo: string): Promise<RepoState> {
    const r = this.repos.get(repo)
    return r ? Promise.resolve(r) : Promise.reject(new Error(`${repo}: 502`))
  }
  addLabels(repo: string, n: number, labels: string[]) {
    return this.rec('addLabels', repo, n, labels)
  }
  removeLabel(repo: string, n: number, label: string) {
    return this.rec('removeLabel', repo, n, label)
  }
  comment(repo: string, n: number, body: string) {
    return this.rec('comment', repo, n, body)
  }
  closeIssue(repo: string, n: number, reason: string) {
    return this.rec('closeIssue', repo, n, reason)
  }
  setMilestone(repo: string, n: number, milestone: number) {
    return this.rec('setMilestone', repo, n, milestone)
  }
  addAssignee(repo: string, n: number, login: string) {
    return this.rec('addAssignee', repo, n, login)
  }
  removeAssignee(repo: string, n: number, login: string) {
    return this.rec('removeAssignee', repo, n, login)
  }
}

export class FakeDiscobox implements Discobox {
  readonly calls: Call[] = []
  private readonly boxes: Box[]
  screenText: string
  constructor(boxes: Box[] = [], screenText = '❯ ') {
    this.boxes = boxes
    this.screenText = screenText
  }
  list() {
    return Promise.resolve(this.boxes)
  }
  start(id: string) {
    this.calls.push(['start', id])
    return Promise.resolve()
  }
  rm(id: string) {
    this.calls.push(['rm', id])
    return Promise.resolve()
  }
  /**
   * What the harness does with a typed line: 'take' it on Enter (echo it,
   * start working), 'hold' it in the input line however often Enter is
   * pressed, or 'drop' the keys (a server restarting under them).
   */
  takes: 'take' | 'hold' | 'drop' = 'take'
  private typed = ''
  send(id: string, text: string) {
    this.calls.push(['send', id, text])
    if (this.takes === 'drop') return Promise.resolve()
    this.typed += text
    if (this.takes === 'hold') {
      const lines = this.screenText.split('\n')
      const at = lines.findLastIndex((l) => /^[\s│]*❯/.test(l))
      if (at >= 0) lines[at] = `${lines[at]}${text}`
      this.screenText = lines.join('\n')
    }
    return Promise.resolve()
  }
  /** The screen after Escape, when it changes. */
  afterEscape: string | undefined
  /** The screen after an Enter with nothing typed (a dialog answered), when it changes. */
  afterDialogEnter: string | undefined
  sendKey(id: string, key: string) {
    this.calls.push(['sendKey', id, key])
    if (key === 'Escape' && this.afterEscape !== undefined) this.screenText = this.afterEscape
    if (key === 'Enter' && this.typed === '' && this.afterDialogEnter !== undefined) {
      this.screenText = this.afterDialogEnter
      this.afterDialogEnter = undefined
    }
    if (key === 'Enter' && this.takes === 'take' && this.typed !== '') {
      this.screenText = `> ${this.typed}\n\n✶ Working… (3s · esc to interrupt)\n\n❯ `
      this.typed = ''
    }
    return Promise.resolve()
  }
  /** The screen after a restart, when it changes. */
  afterRestart: string | undefined
  restart(id: string) {
    this.calls.push(['restart', id])
    if (this.afterRestart !== undefined) this.screenText = this.afterRestart
    return Promise.resolve()
  }
  screen() {
    return Promise.resolve(this.screenText)
  }
  cp(srcs: string[], dest: string, opts: { recursive?: boolean } = {}) {
    this.calls.push(['cp', srcs, dest, !!opts.recursive])
    return Promise.resolve()
  }
  /** What exec answers, by box id. */
  execOut: Record<string, string> = {}
  exec(id: string, argv: string[]) {
    this.calls.push(['exec', id, ...argv])
    return Promise.resolve(this.execOut[id] ?? '')
  }
}

/** The kinds and subjects of a plan, compactly, for assertions. */
export const kinds = (actions: { kind: string }[]): string[] => actions.map((a) => a.kind)

// ------------------------------------------------------------------ launches

const SELF = 'sbx_testmanager000'

export function detail(over: Partial<IssueDetail> = {}): IssueDetail {
  return {
    repo: APP,
    number: 5,
    title: 'an issue',
    state: 'OPEN',
    author: 'the-owner',
    body: '## Done when\nIt works.',
    labels: ['status/ready'],
    milestone: '',
    createdAt: '2026-11-20T00:00:00Z',
    comments: [],
    refs: [],
    ...over,
  }
}

const ROLES: Record<string, string> = {
  'deliver-issue': 'github-deliver',
  'triage-issue': 'github-triage',
  'propose-adr': 'github-deliver',
  'fix-ci': 'github-deliver',
  'rebase-pr': 'github-deliver',
  'pr-check': 'github-triage',
  'validate-release': 'github-deliver',
  'cut-release': 'none',
  norm: 'none',
  prototype: 'github-deliver',
  'transfer-fix': 'github-deliver',
  'migrate-labels': 'github-labels',
  'no-role': '',
}

export function facts(over: Partial<LaunchFacts> = {}, c: Config = config()): LaunchFacts {
  return {
    config: c,
    boxes: [],
    self: SELF,
    host: { load1: 5, freeGiB: 200 },
    nowSec: 1_000_000,
    checkout: { clean: true, atOriginMain: true },
    skillRole: (s) => ROLES[s],
    roleExists: (r) => ['github-deliver', 'github-triage', 'github-labels'].includes(r),
    epics: new Map(),
    ghSecret: 'github-bot',
    skillsDir: '/m/worker-skills',
    ...over,
  }
}
