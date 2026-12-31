// needs-input: a box tagged `needs-input` and its issue's
// `status/needs-input` say the same thing (gates.md row "A worker stops on a
// question": the manager makes sure the box is tagged and the issue
// labelled, setting them if the box didn't; workers, A question without its
// tag).
//
// - Box tagged, issue not labelled: the issue gets `status/needs-input` in
//   place of its other status label. The topic comment is the loop's (it
//   reads the screen), so it is flagged too.
// - Issue labelled, no live box tagged: never tagged from here. Writing a tag
//   starts a sleeping box, and the label may be stale (the question was
//   answered). When no box shows a dialog either, the question was answered:
//   the issue goes back to `status/in-progress` (or `status/blocked` when its
//   box is tagged blocked). A box with a dialog open and no tag: the loop
//   reads the screen. An issue with no box whose newest comment
//   is the bot's asks the owner on the issue itself: no flag.
// - A running box whose agent shows a dialog (`blocked`) and has no tag: the
//   loop reads its screen (a question, or a mechanical prompt it answers).
import { hasStatus, statusesOf, statusSource, statusWord } from '../status.ts'
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { ref } from '../plan.ts'
import type { World } from '../world.ts'
import { OWNER_JOBS, boxesForIssue, isBot, isLive, isLongLived, issueOf } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'needs-input'
const LABEL = 'status/needs-input'
const gate = GATES.question

function run(w: World): Action[] {
  const out: Action[] = []
  const flag = (subject: string, what: string, why: string) =>
    out.push({ kind: 'flag', rule: RULE, subject, what, why, gate })
  const labelled = new Set<string>()
  for (const b of w.boxes) {
    if (!isLive(b) || isLongLived(b) || 'manager' in b.tags) continue
    const repo = b.tags.repo ?? ''
    const n = Number(b.tags.issue)
    const box = `discobox:///${b.id}`
    if ('needs-input' in b.tags) {
      if (!w.repos.has(repo) || !n) continue
      const issue = issueOf(w, repo, n)
      // status/needs-decision is a wait on the owner too (a design choice,
      // f69b833): the tag and that label agree.
      if (
        !issue ||
        hasStatus(w.config, issue, LABEL) ||
        hasStatus(w.config, issue, 'status/needs-decision') ||
        labelled.has(`${repo}#${n}`)
      )
        continue
      if (b.display === 'error') {
        // A failed box can't be answered in: no label, the loop decides.
        flag(
          box,
          `tagged needs-input for ${ref(repo, n)} but the box is in error: relaunch its job or retire it`,
          'a failed box',
        )
        continue
      }
      const status = statusesOf(w.config, issue)
      // Only a worker's own states give way to needs-input; a decision,
      // block or pause the manager set stays, and the loop looks.
      if (
        status.some((s) => !['status/in-progress', 'status/ready', 'status/triaged'].includes(s))
      ) {
        flag(
          ref(repo, n),
          `${box} is tagged needs-input but the issue is ${status.join(', ')}: read the box`,
          'tag and label disagree',
        )
        continue
      }
      labelled.add(`${repo}#${n}`)
      out.push({
        kind: 'label',
        rule: RULE,
        target: { type: 'issue', repo, number: n },
        add: [LABEL],
        remove: status,
        why: `${box} is tagged needs-input`,
        gate,
      })
      flag(
        ref(repo, n),
        `comment the question's topic in a few words (from ${box}'s screen)`,
        'needs-input set from the tag',
      )
    } else if (
      b.state === 'running' &&
      b.agent === 'blocked' &&
      // A box its worker tagged blocked (waiting on other work) reports its
      // agent blocked too; that is no dialog (2026-12-17: vm#290's box,
      // blocked on discobox#1800, was flagged every heartbeat).
      !('blocked' in b.tags) &&
      !(OWNER_JOBS as readonly string[]).includes(b.tags.job ?? '')
    ) {
      flag(
        box,
        `its agent shows a dialog and it isn't tagged needs-input: read its screen (a question: tag it; a mechanical prompt: answer it; Claude Code's "Autocompact now defaults to" picker: Enter, never Escape, which quits Claude Code)`,
        'a dialog without its tag',
      )
    }
  }
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) {
      if (!hasStatus(w.config, i, LABEL)) continue
      const live = boxesForIssue(w, repo.name, i.number).filter(isLive)
      if (live.some((b) => 'needs-input' in b.tags)) continue
      // No box, and the bot spoke last: the question is asked on the issue
      // itself, where the owner answers (2026-12-11: seven owner asks moved
      // there from waiting-external were flagged as nowhere to answer). A
      // person's reply since is the stale-in-progress rule's "unanswered".
      const last = i.comments.at(-1)
      if (live.length === 0 && last && isBot(w, last.author)) continue
      // Answered: its box has no needs-input tag and shows no dialog, so the
      // question is gone; the Status that stayed behind is put back (co-owner,
      // 2026-12-23: "some issues and PRs stay in the blocked or needs input
      // after they are unblocked or the input is provided"). Blocked when the
      // box is tagged blocked, else In progress.
      if (live.length > 0 && !live.some((b) => b.agent === 'blocked')) {
        const back = live.some((b) => 'blocked' in b.tags) ? 'status/blocked' : 'status/in-progress'
        out.push({
          kind: 'label',
          rule: RULE,
          target: { type: 'issue', repo: repo.name, number: i.number },
          add: [back],
          remove: [LABEL],
          why: `${live.map((b) => `discobox:///${b.id}`).join(', ')} has no needs-input tag and no question open`,
          gate,
        })
        continue
      }
      flag(
        ref(repo.name, i.number),
        live.length > 0
          ? `${statusWord(w.config, LABEL)}, but ${live.map((b) => `discobox:///${b.id}`).join(', ')} isn't tagged: read its screen; tag it, or put the issue back to ${statusWord(w.config, 'status/in-progress')}`
          : `${statusWord(w.config, LABEL)} with no live box: the question has nowhere to be answered; ${statusSource(w.config) === 'project' ? 'move it on' : 'relabel it'}`,
        'label and tag disagree',
      )
    }
  }
  return out
}

export const needsInput: Rule = { name: RULE, gates: [GATES.question], run }
