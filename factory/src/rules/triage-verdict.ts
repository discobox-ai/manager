// triage-verdict: a triage worker's verdict, applied (docs/gates.md row
// "Triage verdict"; .agents/skills/triage-intake, Apply the verdict). Was
// scripts/apply-triage, run by hand for each verdict.
//
// A verdict counts when it is newer (posted or last edited: a re-triage
// edits its comment) than the last status/* label put on the issue, so a
// status the owner or a rule set since (a reply taking status/waiting-external
// off, a decision made) is never undone by an old verdict.
//
// - Its labels and status go on (src/triage.ts verdictChange): one type and
//   one priority, a type/flake at least priority/high, and the status its
//   Next calls for in place of any other. Labels the repository doesn't have are
//   left off and said (scripts/apply-triage's POST failed whole on one).
// - "Needs a decision": status/needs-decision, and the owner is told.
// - "Needs … from the reporter": status/waiting-external (its comment asks
//   them by @-mention; the waiting-external rule checks it did).
// - priority/critical: a heads-up for the owner (gates.md, Heads-up).
// - A duplicate, a fix found, a withheld security report, or no Next: the
//   loop reads it (triage-intake: a duplicate is kept and closed by hand).
//
// Then the triage box is retired, once its verdict is on the issue and the
// box isn't mid-turn; never for a `check` verdict, whose box the loop may
// still need.
import { GATES } from '../gates.ts'
import type { OpenIssue, VerdictComment } from '../github.ts'
import { statusSince } from '../github.ts'
import { statusEventsOf, statusView } from '../status.ts'
import { STATUS_LABELS, TYPE_LABELS } from '../labels.ts'
import type { Action, BoxRef } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import { ownersAndBot, parseVerdict, verdictChange } from '../triage.ts'
import type { Box } from '../discobox.ts'
import type { Config } from '../config.ts'
import type { World } from '../world.ts'
import { isLive } from '../world.ts'
import type { Rule } from './rule.ts'
import { botLogins, loginIn, owners } from '../config.ts'

const RULE = 'triage-verdict'
/** Waits on the owner: a newer verdict doesn't replace them (a block it may). */
const WAITING = ['status/needs-decision', 'status/needs-input']
const gate = GATES.triageVerdict

/** When the verdict last changed: posted, or edited by a re-triage. */
export const verdictAt = (v: VerdictComment): string => (v.editedAt > v.at ? v.editedAt : v.at)

/** A repository with every status/* and type/* label (docs/labels.md, Migration). */
export const migrated = (labels: string[]): boolean =>
  [...STATUS_LABELS, ...TYPE_LABELS].every((l) => labels.includes(l))

/** The triage boxes of an issue that can be retired now: live, not the owner's, not mid-turn. */
const retirable = (boxes: Box[], repo: string, n: number, after: string): Box[] =>
  boxes.filter(
    (b) =>
      isLive(b) &&
      b.tags.job === 'triage' &&
      b.tags.repo === repo &&
      b.tags.issue === String(n) &&
      // Launched before the verdict: a re-triage box's own verdict isn't posted yet.
      (b.createdAt === '' || b.createdAt < after) &&
      !(b.state === 'running' && b.agent === 'working'),
  )

/**
 * The actions one verdict calls for. `force` (factory triage apply, by
 * hand) applies it whatever label came since.
 */
export function verdictActions(opts: {
  config: Config
  repo: string
  issue: Pick<OpenIssue, 'number' | 'title' | 'author' | 'labels' | 'fromReport'>
  verdict: VerdictComment
  /** The latest status/* label's time, '' when none went on. */
  statusAt: string
  repoLabels: string[] | undefined
  boxes: Box[]
  force?: boolean
  rule?: string
}): Action[] {
  const { repo, issue, verdict } = opts
  const rule = opts.rule ?? RULE
  const name = ref(repo, issue.number)
  const v = parseVerdict(verdict.body)
  if (!v) return []
  const at = verdictAt(verdict)
  const hasStatus = issue.labels.some((l) => l.startsWith('status/'))
  // A status label whose event wasn't read counts as newer: leave it.
  // A wait on the owner (a decision, a question) is never replaced by a
  // verdict on its own: `factory triage apply` can
  // (2026-12-12: #2444 got status/triaged beside status/needs-decision).
  const waiting = issue.labels.some((l) => WAITING.includes(l))
  const fresh =
    opts.force || (!waiting && at > opts.statusAt && (opts.statusAt !== '' || !hasStatus))
  const out: Action[] = []
  const flag = (what: string, why: string) =>
    out.push({ kind: 'flag', rule, subject: name, what, why, gate })
  if (v.action === 'review') {
    if (fresh)
      flag(
        `the triage verdict says "${v.next || 'nothing next'}": read it (a duplicate: keep one, close the other, triage-intake)`,
        'a verdict with no status to set',
      )
    return out
  }
  if (fresh) {
    const c = verdictChange({
      verdict: v,
      issueLabels: issue.labels,
      issueAuthor: issue.author,
      ownersAndBot: ownersAndBot(owners(opts.config), botLogins(opts.config)),
      repoLabels: opts.repoLabels,
      observedByBot: loginIn(botLogins(opts.config), issue.author) && !issue.fromReport,
    })
    if (c.add.length > 0 || c.remove.length > 0)
      out.push({
        kind: 'label',
        rule,
        target: { type: 'issue', repo, number: issue.number },
        add: c.add,
        remove: c.remove,
        why: `triage verdict (${v.action}): "${v.next.slice(0, 80)}"`,
        gate,
      })
    if (c.unknown.length > 0)
      flag(
        `the verdict proposes ${c.unknown.join(', ')}, which ${repo} doesn't have: left off`,
        'unknown labels',
      )
    if (v.action === 'owner')
      out.push({
        kind: 'tellOwner',
        rule,
        subject: name,
        what: `needs a decision (${issue.title}): ${v.next.length > 160 ? `${v.next.slice(0, 160)}…` : v.next}`,
        why: 'the verdict asks the owner to decide',
        gate,
      })
    if (c.add.includes('priority/critical'))
      out.push({
        kind: 'tellOwner',
        rule,
        subject: name,
        what: `triaged priority/critical, ${c.status}: ${issue.title} (check the rating; work starts first)`,
        why: 'a critical triage is a heads-up, not a gate',
        gate,
      })
  }
  for (const b of retirable(opts.boxes, repo, issue.number, at)) {
    const box: BoxRef = boxRef(b)
    out.push({
      kind: 'retireBox',
      rule,
      box,
      why: `its verdict on ${name} is ${fresh ? 'applied' : 'on the issue'}`,
      gate,
    })
  }
  return out
}

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    // Not migrated: no status labels to set, and no triage there (gates.md).
    if (!migrated(repo.labels)) continue
    for (const i of repo.issues) {
      if (!i.verdict) continue
      // A worker other than triage holds the issue (a delivery or an ADR):
      // its triage is long done, and an old verdict must not relabel it
      // (2026-12-14: #2450 put back to triaged under a live delivery box).
      const working = w.boxes.some(
        (b) =>
          isLive(b) &&
          b.tags.repo === repo.name &&
          b.tags.issue === String(i.number) &&
          !!b.tags.job &&
          b.tags.job !== 'triage',
      )
      if (working) continue
      out.push(
        ...verdictActions({
          config: w.config,
          repo: repo.name,
          // Its status as the source has it (labels, or the project).
          issue: { ...i, labels: statusView(w.config, i) },
          verdict: i.verdict,
          statusAt: statusSince(i, statusEventsOf(w.config, i)),
          repoLabels: repo.labels,
          boxes: w.boxes,
        }),
      )
    }
  }
  return out
}

export const triageVerdict: Rule = { name: RULE, gates: [gate], run }
