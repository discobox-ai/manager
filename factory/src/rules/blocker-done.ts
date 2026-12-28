// blocker-done: a status/blocked issue whose named blockers have all closed
// or merged is flagged for the loop at once (owner, 2026-12-10: Rex phase 2
// sat blocked 16 hours after phase 1 merged; blocked-stale only looks after
// 3 days), to set it ready or say what it still waits on. The blockers are
// the issues and PRs of the same repository its newest blocking comment
// names (github.ts, parseBlockers); one still open keeps it quiet. A comment
// from the loop saying what it still waits on, naming nothing closed, stops
// the flag. A blocker in another repository isn't read: that issue
// waits for blocked-stale and the loop.
//
// gates.md row: "A blocked issue's blockers have all closed or merged".
import { hasStatus, statusWord } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import { isLive } from '../world.ts'
import { prIssues } from './pr-in-review.ts'
import type { Rule } from './rule.ts'

const RULE = 'blocker-done'
const gate = GATES.blockerDone

/** At most this many a run: the first run finds a backlog. */
export const BATCH = 5

function run(w: World): Action[] {
  const out: Action[] = []
  for (const repo of w.repos.values()) {
    const open = new Set([...repo.issues.map((i) => i.number), ...repo.prs.map((p) => p.number)])
    for (const i of repo.issues) {
      if (out.length >= BATCH) return out
      if (!hasStatus(w.config, i, 'status/blocked') || !i.blockers?.length) continue
      // The issue's own PR isn't a blocker, though its blocking comment often
      // names it ("its PR #2381 stays a draft until #2270 merges"): counting it
      // kept #2362 quiet after #2270 closed (2026-12-12).
      const own = new Set(
        repo.prs
          .filter((p) => prIssues({ ...p, repo: repo.name }).includes(i.number))
          .map((p) => p.number),
      )
      const blockers = i.blockers.filter((b) => !own.has(b))
      if (blockers.length === 0) continue
      if (blockers.some((b) => open.has(b))) continue
      const names = blockers.map((b) => `#${b}`).join(', ')
      // A flag, not a relabel: a blocking comment also names what's already
      // done (vm#82 names #89, done, and waits on a krun release), so only
      // the loop can tell (2026-12-10, a dry run would have unblocked 23).
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: ref(repo.name, i.number),
        what: `${statusWord(w.config, 'status/blocked')}, and everything its blocking comment names (${names}) has closed or merged: read what it really waits on; if that's done, set it ${statusWord(w.config, 'status/ready')} with a comment, else comment what it still waits on (which also stops this flag)`,
        why: 'its named blockers closed',
        gate,
      })
    }
  }
  // A box tagged blocked-on=<refs> (owner, 2026-12-12) whose refs have all
  // closed: the loop wakes it and clears the tag. A ref in a repository the
  // manager doesn't watch can't be read, so it keeps the box quiet.
  const open = new Map<string, Set<number>>()
  for (const r of w.repos.values())
    open.set(r.name, new Set([...r.issues.map((i) => i.number), ...r.prs.map((p) => p.number)]))
  for (const b of w.boxes) {
    if (out.length >= BATCH) break
    const raw = b.tags['blocked-on']
    if (!raw || !isLive(b)) continue
    const refs = parseBlockedOn(raw, b.tags.repo ?? '')
    if (refs.length === 0 || refs.some((r) => !open.has(r.repo))) continue
    if (refs.some((r) => open.get(r.repo)!.has(r.number))) continue
    out.push({
      kind: 'flag',
      rule: RULE,
      subject: `discobox:///${b.id}`,
      what: `blocked-on ${raw}, and all of it has closed or merged: read its screen, wake it to carry on, and clear the tag (discobox tag ${b.id} --rm blocked-on)`,
      why: 'what its box waited on closed',
      gate,
    })
  }
  return out
}

/**
 * A blocked-on tag's refs: `2411` in the box's own repository, `vm#123` or
 * `owner/repo#N` elsewhere, separated by spaces. discobox refuses a comma in
 * a tag value (2026-12-28), so commas are read only from older tags.
 */
export function parseBlockedOn(raw: string, home: string): { repo: string; number: number }[] {
  const owner = home.split('/')[0] || 'discobox-ai'
  const out: { repo: string; number: number }[] = []
  for (const part of raw
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean)) {
    const m = /^(?:([\w.-]+\/)?([\w.-]+)#)?(\d+)$/.exec(part)
    if (!m) continue
    const repo = m[2] ? `${m[1] ? m[1].slice(0, -1) : owner}/${m[2]}` : home
    if (repo) out.push({ repo, number: Number(m[3]) })
  }
  return out
}

export const blockerDone: Rule = { name: RULE, gates: [gate], run }
