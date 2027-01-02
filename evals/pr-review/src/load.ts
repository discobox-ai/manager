// Reads newly closed pull requests from GitHub and drafts cases and answers
// from them. Nothing joins the dataset until a person has said yes to it.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runOk } from '../../../factory/src/exec.ts'
import type { AskFn } from './claude.ts'
import { pool } from './claude.ts'
import type { Answer, Case, Dataset, Source } from './dataset.ts'
import { REPO, ROOT, SOURCES, caseId } from './dataset.ts'
import { PASS } from './graders.ts'

type Who = { login: string } | null
type Note = { author: Who; body: string; url: string; createdAt: string }
type Page = { pageInfo: { hasNextPage: boolean } }
export type ClosedPr = {
  number: number
  title: string
  closedAt: string
  updatedAt: string
  mergedAt: string | null
  baseRefOid: string
  comments: Page & { nodes: Note[] }
  reviews: Page & {
    nodes: {
      author: Who
      body: string
      url: string
      submittedAt: string
      state: string
      commit: { oid: string } | null
    }[]
  }
  reviewThreads: Page & {
    nodes: { comments: Page & { nodes: (Note & { originalCommit: { oid: string } | null })[] } }[]
  }
  commits: { nodes: { commit: { oid: string; committedDate: string } }[] }
  /** Its force pushes, oldest first. */
  timelineItems: {
    nodes: {
      createdAt: string
      beforeCommit: { oid: string; committedDate: string } | null
      afterCommit: { oid: string } | null
    }[]
  }
}

/** Something a person wrote on a PR, and the commit it was about. */
export type Remark = { at: string; body: string; url: string; sha: string | null }

const BOTS = new Set(['discobox-bot', 'ibuildthecloud-bot'])
/** The factory's own comments. Some are posted from a person's account. */
const FACTORY =
  /^\s*\*\*(Merge gate|Merge bot|Merge score|Process check|Response to merge score|Evidence updated|Triage)\b/
/** A factory comment that says which head it is about. */
const NAMES_HEAD =
  /^\*\*(?:Merge score|Process check|Process check: missing|Merge gate)\*\* at `?([0-9a-f]{7,40})/
const isPerson = (w: Who): boolean => w !== null && !BOTS.has(w.login) && !w.login.endsWith('[bot]')

export type Score = { at: string; sha: string; total: number }
export function scores(p: ClosedPr): Score[] {
  return p.comments.nodes.flatMap((c) => {
    const m = /^\*\*Merge score\*\* at `?([0-9a-f]{7,40})`?: \*\*(\d+)\/100/.exec(c.body)
    return m?.[1] && m[2] ? [{ at: c.createdAt, sha: m[1], total: Number(m[2]) }] : []
  })
}

/** The last score that the commit a remark is about had when the remark was written. */
export function scoreAt(all: Score[], r: Remark): Score | undefined {
  const { sha } = r
  if (!sha) return undefined
  return all
    .filter((s) => sha.startsWith(s.sha) || s.sha.startsWith(sha))
    .filter((s) => Date.parse(s.at) < Date.parse(r.at))
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1)
}

/**
 * The PR's head when a plain comment was written: the newest thing before it
 * that names a commit, which is a commit, a factory comment, or a force push. A
 * rebase rewrites commit dates, so there may be nothing older than the comment.
 * Then it is the commit that the comment says it read, or the one that the next
 * force push replaced, if that one is older than the comment.
 */
export function headAt(p: ClosedPr, at: string, text = ''): string | null {
  const t = Date.parse(at)
  const pushes = p.timelineItems.nodes
  const seen = [
    ...p.commits.nodes.map((n) => ({ at: n.commit.committedDate, sha: n.commit.oid })),
    ...p.comments.nodes.flatMap((c) => {
      const m = NAMES_HEAD.exec(c.body)
      return m?.[1] ? [{ at: c.createdAt, sha: m[1] }] : []
    }),
    ...pushes.flatMap((e) => (e.afterCommit ? [{ at: e.createdAt, sha: e.afterCommit.oid }] : [])),
  ]
  const before = seen
    .filter((s) => Date.parse(s.at) <= t)
    .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  const read = /\bat `([0-9a-f]{7,40})`/.exec(text)?.[1]
  const replaced = pushes.find((e) => Date.parse(e.createdAt) > t)?.beforeCommit
  const older = replaced && Date.parse(replaced.committedDate) <= t ? replaced.oid : null
  return before?.sha ?? read ?? older
}

export function remarks(p: ClosedPr): Remark[] {
  const plain = p.comments.nodes.map((c) => ({
    ...c,
    at: c.createdAt,
    sha: headAt(p, c.createdAt, c.body),
  }))
  const reviews = p.reviews.nodes.map((r) => ({
    ...r,
    at: r.submittedAt,
    sha: r.commit?.oid ?? null,
  }))
  const inline = p.reviewThreads.nodes.flatMap((t) =>
    t.comments.nodes.map((c) => ({ ...c, at: c.createdAt, sha: c.originalCommit?.oid ?? null })),
  )
  return [...plain, ...reviews, ...inline]
    .filter((r) => r.body.trim() && isPerson(r.author) && !FACTORY.test(r.body))
    .map(({ at, body, url, sha }) => ({ at, body, url, sha }))
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

const truncated = (p: ClosedPr): boolean =>
  [p.comments, p.reviews, p.reviewThreads, ...p.reviewThreads.nodes.map((t) => t.comments)].some(
    (c) => c.pageInfo.hasNextPage,
  )

const NOTE = 'author{login} body url createdAt'
const MORE = 'pageInfo{hasNextPage}'
const FIELDS = `number title closedAt updatedAt mergedAt baseRefOid
  comments(first:100){${MORE} nodes{${NOTE}}}
  reviews(first:50){${MORE} nodes{author{login} body url submittedAt state commit{oid}}}
  reviewThreads(first:50){${MORE} nodes{comments(first:20){${MORE} nodes{${NOTE} originalCommit{oid}}}}}
  commits(last:100){nodes{commit{oid committedDate}}}
  timelineItems(itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT],first:100){nodes{...on HeadRefForcePushedEvent{createdAt beforeCommit{oid committedDate} afterCommit{oid}}}}`

/** The oldest `limit` PRs closed after a time, so that repeated loads leave no gap. */
export async function closedAfter(since: string, limit: number): Promise<ClosedPr[]> {
  const [owner, name] = REPO.split('/')
  const query = `query($after:String){repository(owner:"${owner}",name:"${name}"){pullRequests(states:[MERGED,CLOSED],first:10,after:$after,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{${FIELDS}}}}}`
  const out: ClosedPr[] = []
  for (let after = ''; ;) {
    const args = [
      'gh',
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      ...(after ? ['-f', `after=${after}`] : []),
    ]
    const page = (
      JSON.parse(await runOk(args)) as {
        data: {
          repository: {
            pullRequests: {
              pageInfo: { hasNextPage: boolean; endCursor: string }
              nodes: ClosedPr[]
            }
          }
        }
      }
    ).data.repository.pullRequests
    out.push(...page.nodes.filter((p) => Date.parse(p.closedAt) > Date.parse(since)))
    // Newest update first, and a PR is updated when it closes: nothing later can be newer.
    const last = page.nodes.at(-1)
    if (!page.pageInfo.hasNextPage || !last || Date.parse(last.updatedAt) <= Date.parse(since))
      break
    after = page.pageInfo.endCursor
  }
  return out.toSorted((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt)).slice(0, limit)
}

type Pick = { remark: number; summary: string; category: string; source: Source; quote: string }
const CATEGORIES = [
  'edge_case',
  'regression',
  'design_scope',
  'overbuilt_style',
  'description',
  'test_gap',
  'not_run',
  'issue_step_missed',
]
const SCHEMA = {
  type: 'object',
  properties: {
    problems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          remark: { type: 'integer' },
          summary: { type: 'string' },
          category: { enum: CATEGORIES },
          source: { enum: [...SOURCES] },
          quote: { type: 'string' },
        },
        required: ['remark', 'summary', 'category', 'source', 'quote'],
      },
    },
  },
  required: ['problems'],
}

/** "?" until a person decides. Anything but yes or no stops `accept`. */
type Keep = { keep: string }
export type Drafts = {
  /** When these PRs are accepted, the next load starts after this time. */
  through: string
  prs: number[]
  /** The PRs that AI gave no usable answer for. Another load reads them again. */
  failed: number[]
  /** What the script could not work out, for the person to look at. */
  notes: string[]
  cases: (Case & Keep)[]
  answers: (Omit<Answer, 'id'> & Keep & { quote: string })[]
}

/** The full SHA and its merge base with the PR's base branch. */
export type Resolve = (sha: string, baseRefOid: string) => Promise<{ sha: string; base: string }>
export const resolveOnGitHub: Resolve = async (sha, baseRefOid) => {
  const out = await runOk([
    'gh',
    'api',
    `repos/${REPO}/compare/${baseRefOid}...${sha}?per_page=1`,
    '--jq',
    '.merge_base_commit.sha',
  ])
  const full = await runOk(['gh', 'api', `repos/${REPO}/commits/${sha}`, '--jq', '.sha'])
  return { sha: full.trim(), base: out.trim() }
}

export async function draft(
  prs: ClosedPr[],
  o: { ask: AskFn; model: string; concurrency: number; resolve: Resolve },
): Promise<Drafts> {
  if (!prs.length) throw new Error('there are no newly closed PRs')
  const prompt = readFileSync(join(ROOT, 'prompts/load.md'), 'utf8')
  const empty = mkdtempSync(join(tmpdir(), 'pr-review-eval-load-'))
  const d: Drafts = {
    through: prs
      .map((p) => p.closedAt)
      .toSorted((a, b) => Date.parse(b) - Date.parse(a))[0] as string,
    prs: prs.map((p) => p.number),
    failed: [],
    notes: [],
    cases: [],
    answers: [],
  }
  try {
    const settled = await pool(prs, o.concurrency, async (p) => {
      const said = remarks(p)
      if (!said.length) return { p, said, problems: [] as Pick[] }
      const input = {
        title: p.title,
        remarks: said.map((r, i) => ({ number: i + 1, body: r.body })),
      }
      const reply = await o.ask({
        prompt: `${prompt}\n\n${JSON.stringify(input, null, 2)}\n`,
        schema: SCHEMA,
        model: o.model,
        effort: 'medium',
        cwd: empty,
        files: false,
      })
      const { problems } = reply.value as { problems: Pick[] }
      const wrong = problems.find((x) => !said[x.remark - 1])
      if (wrong) throw new Error(`AI named remark ${wrong.remark}, which is not there`)
      return { p, said, problems }
    })
    const picked = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []))
    for (const [i, s] of settled.entries()) {
      const n = prs[i]?.number
      if (s.status === 'fulfilled' || n === undefined) continue
      d.failed.push(n)
      d.notes.push(`#${n}: not read: ${(s.reason as Error).message}`)
    }
    const clean: (Case & Keep)[] = []
    for (const { p, said, problems } of picked) {
      if (truncated(p))
        d.notes.push(
          `#${p.number}: it has more comments than one read returns; read the rest by hand`,
        )
      const all = scores(p)
      const make = async (
        sha: string,
        before: string,
        kind: Case['kind'],
      ): Promise<Case & Keep> => {
        const r = await o.resolve(sha, p.baseRefOid)
        const then = all
          .filter((s) => r.sha.startsWith(s.sha) && Date.parse(s.at) <= Date.parse(before))
          .at(-1)
        return {
          keep: '?',
          id: caseId(p.number, r.sha),
          pr: p.number,
          ...r,
          before,
          kind,
          effort: 'medium',
          factoryScore: then?.total ?? null,
        }
      }
      for (const x of problems) {
        const r = said[x.remark - 1] as Remark
        let id: string | null = null
        // A case can't show what the sponsor wanted, so an intent answer gets none.
        if (x.source !== 'intent') {
          if (!r.sha) d.notes.push(`#${p.number}: no commit known for ${r.url}`)
          else {
            const c = await make(r.sha, r.at, 'known').catch((e: Error) => {
              d.notes.push(`#${p.number}: ${r.sha}: ${e.message}`)
            })
            if (c) {
              const same = d.cases.find((y) => y.id === c.id)
              if (!same) d.cases.push(c)
              id = c.id
            }
          }
        }
        d.answers.push({
          keep: '?',
          pr: p.number,
          case: id,
          source: x.source,
          category: x.category,
          summary: x.summary,
          comment: r.url,
          at: r.at,
          after90: (scoreAt(all, r)?.total ?? 0) >= PASS,
          quote: x.quote,
        })
      }
      const good = all.find((s) => s.total >= PASS)
      const approved = p.reviews.nodes.some((r) => r.state === 'APPROVED' && isPerson(r.author))
      if (!problems.length && good && approved && p.mergedAt) {
        const c = await make(good.sha, good.at, 'clean').catch((e: Error) => {
          d.notes.push(`#${p.number}: ${good.sha}: ${e.message}`)
        })
        if (c) clean.push(c)
      }
    }
    // About as many clean PRs as PRs with problems, so a run's cost stays small.
    d.cases.push(...clean.slice(0, Math.max(2, d.cases.length)))
    d.notes = [...new Set(d.notes)]
    return d
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
}

/** Joins a second reading of the PRs that failed to the drafts, which a person may have edited. */
export function retried(old: Drafts, again: Drafts): Drafts {
  const notes = old.notes.filter((n) => !again.prs.some((p) => n.startsWith(`#${p}: not read: `)))
  return {
    ...old,
    failed: [...old.failed.filter((n) => !again.prs.includes(n)), ...again.failed],
    notes: [...notes, ...again.notes],
    cases: [...old.cases, ...again.cases],
    answers: [...old.answers, ...again.answers],
  }
}

/**
 * Drafts from a comment that the answer key already cites. One comment can hold
 * several problems, so this is a question for a person and not a refusal.
 */
export function seenBefore(d: Dataset, drafted: Drafts['answers']): string[] {
  return drafted
    .filter((a) => a.keep !== 'no')
    .flatMap((a) => {
      const ids = d.answers.filter((x) => x.comment === a.comment).map((x) => x.id)
      return ids.length
        ? [`"${a.summary}" may be there already: ${ids.join(', ')} cite ${a.comment}`]
        : []
    })
}

/**
 * Adds what a person said yes to. Refuses while anything is undecided. A case
 * that is already saved stays as it is, and new answers join it.
 */
export function accept(d: Dataset, drafts: Drafts): Dataset {
  if (drafts.failed.length)
    throw new Error(
      `#${drafts.failed.join(', #')} could not be read: run load again, or empty "failed" to leave them out`,
    )
  const items = [...drafts.cases, ...drafts.answers]
  const open = items.filter((x) => x.keep !== 'yes' && x.keep !== 'no').length
  if (open) throw new Error(`${open} drafts still need "keep": "yes" or "no"`)
  let n = Math.max(0, ...d.answers.map((a) => Number(a.id.slice(1))))
  const answers = drafts.answers
    .filter((a) => a.keep === 'yes')
    .map(({ keep: _keep, quote: _quote, ...a }): Answer => ({
      id: `F${String(++n).padStart(2, '0')}`,
      ...a,
    }))
  const saved = new Set(d.cases.map((c) => c.id))
  const cases = drafts.cases
    .filter((c) => c.keep === 'yes' && !saved.has(c.id))
    .map(({ keep: _keep, ...c }): Case => c)
  return { cases: [...d.cases, ...cases], answers: [...d.answers, ...answers] }
}
