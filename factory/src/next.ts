// factory launch next: which issue starts next, and with which worker skill
// (docs/gates.md, "`status/ready` and a free slot" and "New issue, no
// `status/*` label, in a migrated repository"; docs/labels.md, Next up).
// Pure: it ranks what commands/launch.ts read, and says why for each pick.
import type { Config } from './config.ts'
import { botLogin } from './config.ts'
import type { Box } from './discobox.ts'
import type { IssueDetail, Queue, QueueIssue } from './github.ts'
import { fastTrackPrompt } from './launch.ts'
import { STATUS_LABELS, TRACKING, TYPE_LABELS } from './labels.ts'
import { lastVerdict, nextOf, triageAction } from './triage.ts'
import { isLive } from './world.ts'
import { unsponsored } from './sponsor.ts'

export { STATUS_LABELS, TYPE_LABELS } from './labels.ts'
export { triageAction } from './triage.ts'
export type { TriageAction } from './triage.ts'

export const missingLabels = (q: Queue): string[] =>
  [...STATUS_LABELS, ...TYPE_LABELS].filter((l) => !q.labels.includes(l))

/**
 * Issues filed before this were never triaged: the untriaged backlog, which
 * waits until nothing in groups 1-4 is ready (owner, 2026-11-04).
 */
export const BACKLOG_BEFORE = '2026-11-04'

const PRIORITIES = ['priority/critical', 'priority/high', 'priority/medium', 'priority/low']

export const priorityRank = (labels: string[]): number => {
  const i = PRIORITIES.findIndex((p) => labels.includes(p))
  return i < 0 ? PRIORITIES.length : i
}

const priorityName = (labels: string[]): string =>
  PRIORITIES.find((p) => labels.includes(p)) ?? 'no priority'

const short = (repo: string, n: number): string => `${repo.split('/').pop()}#${n}`

/** `owner/name#N` or `name#N` (manager.yaml focus, release.alsoIn) against an issue. */
function listed(entries: string[], i: QueueIssue): boolean {
  return entries.some((e) => {
    const m = /^(?:([\w.-]+\/)?([\w.-]+))?#(\d+)$/.exec(e.trim())
    if (!m) return false
    const repo = m[2] ? `${m[1] ?? `${i.repo.split('/')[0]}/`}${m[2]}` : i.repo
    return repo === i.repo && Number(m[3]) === i.number
  })
}

/**
 * A finding release validation filed (owner, 2026-11-04: they always come
 * first): an issue outside release-validation that links a validation run.
 */
const isValidationFinding = (i: QueueIssue): boolean =>
  !i.repo.endsWith('/release-validation') && /release-validation(#\d+|\/)/.test(i.body)

export type Group = { rank: number; name: string }

/** docs/labels.md, Next up: the group a ready issue starts in. */
export function groupOf(i: QueueIssue, c: Config): Group {
  if (listed(c.focus, i)) return { rank: 0, name: 'focus (manager.yaml focus)' }
  if (i.labels.includes('type/flake')) return { rank: 1, name: 'blocker: type/flake' }
  if (isValidationFinding(i)) return { rank: 1, name: 'blocker: a release-validation finding' }
  const r = c.release
  if ((r.milestone && i.repo === r.repo && i.milestone === r.milestone) || listed(r.alsoIn, i))
    return { rank: 2, name: `the release milestone (${r.milestone || 'release.alsoIn'})` }
  if (r.next && i.repo === r.repo && i.milestone === r.next)
    return { rank: 3, name: `the next release (${r.next})` }
  return { rank: 4, name: 'everything else triaged' }
}

export type Candidate = {
  issue: QueueIssue
  kind: 'ready' | 'triage'
  /** Sort key: phase (new triage, ready, backlog triage), group, priority, age. */
  key: number[]
  why: string
}

const status = (i: QueueIssue): string[] => i.labels.filter((l) => l.startsWith('status/'))

/**
 * Every issue that could start, best first:
 *
 * 1. New issues to triage (gates.md: a triage worker starts when one
 *    arrives, within workers.triageMax): a reported flake first, then the
 *    release milestone, then highest priority, then newest.
 * 2. status/ready issues by Next up: focus, blockers, the release
 *    milestone, the next release, the rest; each by priority, oldest first.
 * 3. The untriaged backlog (filed before 2026-11-04), in triage's order.
 *
 * Only migrated repositories' untriaged issues; a `Flaky: ` report is
 * triaged like any other (owner, 2026-12-11). A `tracking`
 * issue (a release status issue, an epic) is never picked.
 */
export function rank(
  queues: Queue[],
  c: Config,
  /**
   * The issue the owner or a co-owner said goes (`launch next --owner-go`):
   * picked when it's status/triaged too, as their word is its sponsor and
   * its ready (2026-12-11: #2400 and #2405 were triaged, and --owner-go
   * started nothing).
   */
  ownerGo?: { repo: string; issue: number },
): Candidate[] {
  const out: Candidate[] = []
  for (const q of queues) {
    const migrated = missingLabels(q).length === 0
    for (const i of q.issues) {
      // An umbrella issue: no worker can deliver it (owner, 2026-11-30).
      if (i.labels.includes(TRACKING)) continue
      const st = status(i)
      const prio = priorityRank(i.labels)
      const age = Date.parse(i.createdAt) || 0
      const go =
        !!ownerGo &&
        ownerGo.repo === i.repo &&
        ownerGo.issue === i.number &&
        st.includes('status/triaged')
      if (st.includes('status/ready') || go) {
        const g = groupOf(i, c)
        out.push({
          issue: i,
          kind: 'ready',
          key: [1, g.rank, prio, age],
          why: `status/ready; ${g.name}; ${priorityName(i.labels)}; filed ${i.createdAt.slice(0, 10)}`,
        })
      } else if (st.length === 0 && migrated) {
        const backlog = i.createdAt < BACKLOG_BEFORE
        const flake = i.labels.includes('type/flake')
        const inMilestone =
          !!c.release.milestone && i.repo === c.release.repo && i.milestone === c.release.milestone
        out.push({
          issue: i,
          kind: 'triage',
          key: [backlog ? 2 : 0, flake ? 0 : inMilestone ? 1 : 2, prio, -age],
          why: `untriaged${backlog ? ' (the backlog: nothing ready waits)' : ''}; ${flake ? 'a reported flake' : inMilestone ? 'in the release milestone' : priorityName(i.labels)}; filed ${i.createdAt.slice(0, 10)}`,
        })
      }
    }
  }
  const cmp = (a: number[], b: number[]): number => {
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return (a[k] ?? 0) - (b[k] ?? 0)
    return 0
  }
  return out.sort(
    (x, y) =>
      cmp(x.key, y.key) ||
      x.issue.repo.localeCompare(y.issue.repo) ||
      x.issue.number - y.issue.number,
  )
}

/** Why a candidate can't start now, or undefined when it can. */
export function blocked(
  cand: Candidate,
  opts: { config: Config; boxes: Box[]; triageFull: boolean; ownerGo?: boolean },
): string | undefined {
  const i = cand.issue
  const holders = opts.boxes.filter(
    (b) => isLive(b) && b.tags.repo === i.repo && b.tags.issue === String(i.number),
  )
  if (holders[0]) return `held by discobox:///${holders[0].id} (${holders[0].tags.job ?? 'no job'})`
  const w = opts.config.workers
  if (w.paused && !w.pausedExcept.includes(i.number)) return 'outside workers.pausedExcept'
  if (cand.kind === 'triage' && opts.triageFull) return 'workers.triageMax reached'
  // A person sponsors each piece of work (owner, 2026-12-11; src/sponsor.ts),
  // or the owner or a co-owner said this one goes (`launch next --owner-go`).
  if (cand.kind === 'ready' && !opts.ownerGo) {
    const why = unsponsored(i, botLogin(opts.config))
    if (why) return why
  }
  return undefined
}

export type Route = { skill: string; prompt?: string; why: string } | { skip: string }

/** The last triage verdict's `**Next:**` line, lowercased. */
export function verdictNext(d: IssueDetail): string | undefined {
  const v = lastVerdict(d.comments)
  return v ? nextOf(v.body) : undefined
}

const ADR_PATH = /(^|\/)docs\/adr\//

/** A PR of ours that is an ADR for the issue: `Part of #N`, touching docs/adr. */
const adrPrs = (d: IssueDetail) =>
  d.refs.filter(
    (r) =>
      r.repo === d.repo &&
      new RegExp(`Part of #${d.number}([^0-9]|$)`, 'i').test(r.body) &&
      r.files.some((f) => ADR_PATH.test(f)),
  )

/**
 * The worker skill for an issue (gates.md, "`status/ready` and a free
 * slot"): with no design question, or one an accepted ADR covers,
 * `deliver-issue`; otherwise `deliver-issue` on the fast track if the issue
 * is labelled `adr-fast-track`, else `propose-adr`. Untriaged: `triage-issue`.
 */
export function route(cand: Candidate, d: IssueDetail): Route {
  if (cand.kind === 'triage') return { skill: 'triage-issue', why: 'no status/* label: triage it' }
  const n = cand.issue.number
  if (d.labels.includes('adr-fast-track'))
    return {
      skill: 'deliver-issue',
      prompt: fastTrackPrompt(d.repo, n),
      why: 'adr-fast-track: the ADR and its implementation in one PR',
    }
  const next = verdictNext(d)
  const action = next === undefined ? undefined : triageAction(next)
  const said = `triage says "${(next ?? '').slice(0, 60)}"`
  const design = d.labels.includes('type/adr') || action === 'adr'
  if (!design)
    return {
      skill: 'deliver-issue',
      // A decision, a reply or a blocker the verdict named is past: the
      // issue is status/ready.
      why:
        next === undefined
          ? 'no triage verdict: no design question on record'
          : `${said} (${action}), and it is ready now: no design question`,
    }
  const adrs = adrPrs(d)
  const merged = adrs.find((r) => r.state === 'MERGED')
  if (merged)
    return {
      skill: 'deliver-issue',
      why: `its ADR PR ${short(d.repo, merged.number)} merged (accepted): implement it`,
    }
  const open = adrs.find((r) => r.state === 'OPEN')
  if (open)
    return { skip: `its ADR PR ${short(d.repo, open.number)} is open: the owner's to merge` }
  return {
    skill: 'propose-adr',
    why: `${d.labels.includes('type/adr') ? 'type/adr' : said}: a design question, no accepted ADR`,
  }
}
