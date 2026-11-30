// finished: retire a worker whose job is over, and close an issue its PR
// delivered without closing.
//
// gates.md rows:
//   "A PR merges": closes its issue if it's still open, and retires its
//     worker as it sleeps (archived with `discobox rm`, never woken first).
//   "A finished worker": archives it.
//
// A box is finished when its PR (its `pr` tag) merged or closed, or, with
// no open PR, when its issue closed. Its `pr` tag is all that says which
// PR is its own, so the two-PR case is checked before retiring (2026-11-18:
// a stale tag archived a worker mid-rebase): an issue still open after a
// merge, with another open PR of ours on it or a PR body that says "Part of",
// means the work goes on, and the loop is told instead.
//
// Never touched: the long-lived boxes, the owner's own (adhoc, prototype),
// the manager itself, and a box whose agent is working right now.
import { GATES } from '../gates.ts'
import type { Gate } from '../gates.ts'
import type { Box } from '../discobox.ts'
import type { Lookup, RepoState } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, ref } from '../plan.ts'
import type { World } from '../world.ts'
import { OWNER_JOBS, isBot, isLive, isLongLived } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'finished'

/** An open PR of ours, other than `except`, that says it closes or is part of issue n. */
function otherOpenPr(w: World, repo: RepoState, n: number, except: number): number | undefined {
  const mention = new RegExp(`(^|[^\\w/])#${n}(?!\\d)`)
  return repo.prs.find(
    (p) =>
      p.number !== except &&
      isBot(w, p.author) &&
      (p.closes.some((i) => i.number === n) || mention.test(p.body)),
  )?.number
}

const partOf = (body: string, n: number): boolean =>
  new RegExp(`part of #${n}(?!\\d)`, 'i').test(body)

function state(repo: RepoState, n: number): Lookup['state'] | 'OPEN' | undefined {
  if (repo.prs.some((p) => p.number === n)) return 'OPEN'
  if (repo.issues.some((i) => i.number === n)) return 'OPEN'
  return repo.lookups.get(n)?.state
}

function judge(w: World, b: Box, repo: RepoState): Action[] {
  const box = boxRef(b)
  const issue = Number(b.tags.issue) || 0
  const pr = Number(b.tags.pr) || 0
  const issueState = issue ? state(repo, issue) : undefined
  const prState = pr ? state(repo, pr) : undefined
  const prLookup = pr ? repo.lookups.get(pr) : undefined
  const prBody = prLookup?.kind === 'pr' ? prLookup.body : ''
  const busy = b.state === 'running' && b.agent === 'working'
  const retire = (why: string, gate: Gate = GATES.finished): Action =>
    busy
      ? {
          kind: 'flag',
          rule: RULE,
          subject: `discobox:///${b.id}`,
          what: `finished (${why}) but its agent is working: retire it once it stops`,
          why,
          gate,
        }
      : { kind: 'retireBox', rule: RULE, box, why, gate }

  if (prState === 'MERGED' || prState === 'CLOSED') {
    const verb = prState === 'MERGED' ? 'merged' : 'closed'
    const prName = ref(b.tags.repo ?? '', pr)
    if (issue && issueState === 'OPEN') {
      const other = otherOpenPr(w, repo, issue, pr)
      if (other !== undefined) {
        return [
          {
            kind: 'flag',
            rule: RULE,
            subject: `discobox:///${b.id}`,
            what: `its pr tag says ${prName} (${verb}), but ${ref(repo.name, other)} is open on ${ref(repo.name, issue)}: retag it pr=${other} (workers, Retire)`,
            why: 'two PRs for one issue',
            gate: GATES.prMerges,
          },
        ]
      }
      if (prState === 'CLOSED')
        return [retire(`${prName} closed unmerged; ${ref(repo.name, issue)} stays open`)]
      if (partOf(prBody, issue)) {
        return [
          {
            kind: 'flag',
            rule: RULE,
            subject: ref(repo.name, issue),
            what: `${prName} merged as "Part of" it and nothing else is open: is more work due, or is it done? (discobox:///${b.id} not retired)`,
            why: 'a partial delivery',
            gate: GATES.prMerges,
          },
        ]
      }
      return [
        {
          kind: 'closeIssue',
          rule: RULE,
          repo: repo.name,
          number: issue,
          reason: 'completed',
          comment: `Delivered in #${pr}.`,
          why: `${prName} merged without closing it`,
          gate: GATES.prMerges,
        },
        retire(`${prName} merged`, GATES.prMerges),
      ]
    }
    return [retire(`${prName} ${verb}`, prState === 'MERGED' ? GATES.prMerges : GATES.finished)]
  }
  if (issue && (issueState === 'CLOSED' || issueState === 'MERGED') && prState !== 'OPEN') {
    return [retire(`${ref(repo.name, issue)} is closed${pr ? '' : ' and it has no PR'}`)]
  }
  if (issue && issueState === 'CLOSED' && prState === 'OPEN') {
    return [
      {
        kind: 'flag',
        rule: RULE,
        subject: `discobox:///${b.id}`,
        what: `${ref(repo.name, issue)} is closed but its PR ${ref(repo.name, pr)} is open: close the PR or reopen the issue`,
        why: 'an open PR for a closed issue',
        gate: GATES.finished,
      },
    ]
  }
  return []
}

function run(w: World): Action[] {
  const out: Action[] = []
  for (const b of w.boxes) {
    const repo = w.repos.get(b.tags.repo ?? '')
    if (!repo || !isLive(b) || 'manager' in b.tags || isLongLived(b)) continue
    if ((OWNER_JOBS as readonly string[]).includes(b.tags.job ?? '')) continue
    out.push(...judge(w, b, repo))
  }
  return out
}

export const finished: Rule = { name: RULE, gates: [GATES.prMerges, GATES.finished], run }
