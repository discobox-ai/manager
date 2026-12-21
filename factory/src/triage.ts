// A triage verdict (worker-skills/triage-issue §4): the comment whose first
// line is `**Triage:** type/bug · area/server · priority/high · size small`
// and whose `**Next:**` line says what comes next. Pure: parsing, and the
// label change a verdict calls for (docs/gates.md, "Triage verdict";
// .agents/skills/triage-intake). The heartbeat's triage-verdict rule and
// `factory triage apply` both use it.
import { PRIORITY_LABELS, STATUS_LABELS, TYPE_LABELS } from './labels.ts'
import { BUG, FLAKE, TEST_ONLY } from './sponsor.ts'

export type TriageAction =
  | 'owner'
  | 'reporter'
  | 'platform'
  | 'adr'
  | 'blocked'
  | 'deliver'
  | 'test-only'
  | 'review'

/** A comment with a body: the GitHub shapes the verdict is read from. */
export type BodyComment = { author: string; at: string; body: string; editedAt?: string }

/** The last `**Triage` comment, as scripts/apply-triage chose it. */
export const lastVerdict = <C extends { body: string }>(comments: C[]): C | undefined =>
  comments.filter((c) => c.body.startsWith('**Triage')).at(-1)

/** A verdict's `**Next:**` line, lowercased, without the `Next:` (undefined: none). */
export function nextOf(body: string): string | undefined {
  const line = body.split('\n').find((l) => l.startsWith('**Next'))
  return line
    ?.toLowerCase()
    .replace(/\*\*/g, '')
    .replace(/^next:\s*/, '')
    .trim()
}

/** The labels the verdict's first line proposes: type, area, priority, platform. */
export function proposedLabels(body: string): string[] {
  const first = body.split('\n').find((l) => l.startsWith('**Triage')) ?? ''
  const found = first.match(/(?:type|area|priority|platform)\/[a-z0-9-]+/g) ?? []
  return [...new Set(found)].sort()
}

/**
 * What a verdict's `Next` asks for, first match wins: scripts/apply-triage's
 * case statement, plus "from the reporter" in any wording, and a duplicate
 * or a fix found named before the looser matches. `adr` is a design
 * question open (gates.md: it gets an ADR first).
 */
export function triageAction(next: string): TriageAction {
  const n = next.toLowerCase()
  const starts = (...p: string[]) => p.some((x) => n.startsWith(x))
  const has = (...p: string[]) => p.some((x) => n.includes(x))
  if (starts('needs a decision')) return 'owner'
  if (starts('needs the ', 'needs a reply', 'needs more')) return 'reporter'
  if (starts('needs ') && has('from the reporter', 'from the author', 'from @')) return 'reporter'
  if (starts('needs a windows', 'needs a mac')) return 'platform'
  if (starts('ready to deliver, needs a design', 'needs an adr', 'needs a design')) return 'adr'
  // The fix changes only test code: the one kind of work that needs no
  // sponsor (owner, 2026-12-11; src/sponsor.ts).
  if (starts('ready to deliver, test only', 'ready to deliver, test-only')) return 'test-only'
  if (
    (starts('ready to deliver (') && has('after')) ||
    (starts('ready to deliver') && has('after #'))
  )
    return 'blocked'
  if (starts('ready to deliver')) return 'deliver'
  if (starts('duplicate', 'fixed on', 'not a bug', 'close')) return 'review'
  if (has('adr', 'design first')) return 'adr'
  if (has('decision', 'decide')) return 'owner'
  if (has('after #', 'blocked', 'waits on', 'once #')) return 'blocked'
  if (has('ready to deliver')) return 'deliver'
  return 'review'
}

/** The status a verdict sets; undefined: the loop reads it (a duplicate, a fix found). */
export const STATUS_FOR: Record<TriageAction, string | undefined> = {
  owner: 'status/needs-decision',
  // triage-intake: "needs … from the reporter" waits on an outside party,
  // never status/needs-input (that is the owner, in a box).
  reporter: 'status/waiting-external',
  platform: 'status/blocked',
  // Triage ends at status/triaged: a person sponsors the work by assigning
  // and readying it (owner, 2026-12-11). A design question still gets an
  // ADR first when it's picked up (launch next routes it to propose-adr).
  adr: 'status/triaged',
  blocked: 'status/blocked',
  deliver: 'status/triaged',
  // Test-only work is the one exception: ready, and labelled test-only.
  'test-only': 'status/ready',
  review: undefined,
}

export type Verdict = {
  labels: string[]
  next: string
  action: TriageAction
}

export function parseVerdict(body: string): Verdict | undefined {
  if (!body.startsWith('**Triage')) return undefined
  const next = nextOf(body) ?? ''
  return { labels: proposedLabels(body), next, action: next ? triageAction(next) : 'review' }
}

/** The owner, the co-owners and the bot (every bot login): an issue they filed has no outside reporter. */
export const ownersAndBot = (
  owner: string | string[],
  bot: string | readonly string[],
): string[] => [
  ...(Array.isArray(owner) ? owner : [owner]),
  ...(typeof bot === 'string' ? [bot] : bot),
]

export type Change = {
  add: string[]
  remove: string[]
  /** The status it sets; undefined for `review`. */
  status: string | undefined
  /** Proposed labels the repository doesn't have: left off, and said. */
  unknown: string[]
}

/**
 * The labels a verdict changes on an issue, as gates.md's Triage verdict row
 * says: its type, areas, platform and priority (one type and one priority:
 * a verdict's replaces the issue's), a type/flake at least priority/high,
 * and the status its Next calls for in place of any other.
 */
export function verdictChange(opts: {
  verdict: Verdict
  issueLabels: string[]
  issueAuthor: string
  /** The owner, co-owners and bot (ownersAndBot). */
  ownersAndBot: string[]
  /** The repository's labels; undefined: unknown, propose them all. */
  repoLabels: string[] | undefined
  /** The bot opened it from what the factory observed, not Norm from a report (sponsor.ts, observed). */
  observedByBot?: boolean
}): Change {
  const v = opts.verdict
  let want = [...v.labels]
  if (
    want.includes('type/flake') &&
    !['priority/critical', 'priority/high'].some((p) => want.includes(p))
  ) {
    want = want.filter((l) => !l.startsWith('priority/'))
    want.push('priority/high')
  }
  const types = want.filter((l) => TYPE_LABELS.includes(l))
  const prios = want.filter((l) => PRIORITY_LABELS.includes(l))
  // One of each: the first type, the highest priority.
  if (types.length > 1) want = want.filter((l) => !types.slice(1).includes(l))
  if (prios.length > 1) {
    const top = PRIORITY_LABELS.find((p) => prios.includes(p))
    want = want.filter((l) => !l.startsWith('priority/') || l === top)
  }
  let status = STATUS_FOR[v.action]
  // A reporter who is the owner, a co-owner or the bot isn't an outside
  // party: their answer is the owner's input (2026-12-11: seven such issues,
  // #2329 among them, sat in waiting-external).
  if (v.action === 'reporter' && opts.ownersAndBot.includes(opts.issueAuthor))
    status = 'status/needs-input'
  // A re-triage never takes back a ready someone already put on: it stays
  // ready (its sponsor, if any, still counts).
  if (status === 'status/triaged' && opts.issueLabels.includes('status/ready'))
    status = 'status/ready'
  // A flaky test's fix goes straight to ready, with no sponsor
  // (owner, 2026-12-16: "make flaky tests never need a sponsor and also immediately go through").
  if (status === 'status/triaged' && v.action === 'deliver' && want.includes(FLAKE))
    status = 'status/ready'
  // So does a bug the factory observed and filed itself (owner, 2026-12-21:
  // "Fixes like this shouldnt need sponsorship and should get fixed
  // immediately"), at any priority.
  if (
    status === 'status/triaged' &&
    v.action === 'deliver' &&
    want.includes(BUG) &&
    opts.observedByBot
  )
    status = 'status/ready'
  if (status) want.push(status)
  if (v.action === 'test-only') want.push(TEST_ONLY)
  const unknown = opts.repoLabels ? want.filter((l) => !opts.repoLabels!.includes(l)) : []
  want = want.filter((l) => !unknown.includes(l))
  const has = opts.issueLabels
  const add = want.filter((l) => !has.includes(l))
  const single = (group: string[]) => {
    const mine = want.filter((l) => group.includes(l))
    return mine.length > 0 ? has.filter((l) => group.includes(l) && !mine.includes(l)) : []
  }
  const remove = [...single(TYPE_LABELS), ...single(PRIORITY_LABELS), ...single(STATUS_LABELS)]
  return { add, remove, status, unknown }
}
