// The index's groups, in the order the page shows them. Every open PR and
// waiting issue lands in exactly one; what can be acted on comes first.
import {
  approvalHolds,
  isAnswered,
  issueExternallyBlocked,
  prBlocked,
  prExternallyBlocked,
  prNeedsOwner,
  stage,
  type Report,
  type WaitingIssue,
} from './data.ts'
import { isIssueSnoozed, isSnoozed } from './snooze.ts'

// The lists' groups, top to bottom: PRs ready for approval, issues waiting on
// a decision or input, the rest of the open PRs, snoozed, approved.
export type Entry = { kind: 'pr'; r: Report } | { kind: 'issue'; i: WaitingIssue }
export function groupsOf(reports: Report[], issues: WaitingIssue[]) {
  const pr = (test: (r: Report) => boolean): Entry[] =>
    reports.filter(test).map((r) => ({ kind: 'pr', r }))
  const iss = (test: (i: WaitingIssue) => boolean): Entry[] =>
    issues.filter(test).map((i) => ({ kind: 'issue', i }))
  // In play: not approved (or the merge bot asks for a re-approval), not
  // snoozed, not waiting on someone outside.
  const live = (r: Report) =>
    !approvalHolds(r) && !isSnoozed(r) && !prExternallyBlocked(r) && !prBlocked(r)
  const liveIssue = (i: WaitingIssue) =>
    !isIssueSnoozed(i) && !issueExternallyBlocked(i) && !isAnswered(i)
  return [
    {
      key: 'ready',
      title: 'Ready for approval',
      entries: pr((r) => live(r) && stage(r) === 'ready'),
    },
    {
      key: 'issues',
      title: 'Needs your input',
      entries: [
        ...pr((r) => live(r) && stage(r) !== 'ready' && prNeedsOwner(r)),
        ...iss(liveIssue),
      ],
    },
    {
      key: 'open',
      title: 'Open · not blocked, not ready, not waiting on you',
      entries: pr((r) => live(r) && stage(r) !== 'ready' && !prNeedsOwner(r)),
    },
    {
      key: 'snoozed',
      title: 'Snoozed · back when they change',
      entries: [
        ...pr((r) => !approvalHolds(r) && isSnoozed(r) && !prExternallyBlocked(r)),
        ...iss((i) => isIssueSnoozed(i) && !issueExternallyBlocked(i)),
      ],
    },
    {
      key: 'answered',
      title: 'Answered · back when someone replies',
      entries: iss((i) => isAnswered(i) && !isIssueSnoozed(i) && !issueExternallyBlocked(i)),
    },
    {
      key: 'blocked',
      title: 'Blocked or paused · on another issue, PR or release',
      entries: pr(
        (r) => !approvalHolds(r) && !isSnoozed(r) && !prExternallyBlocked(r) && prBlocked(r),
      ),
    },
    {
      key: 'external',
      title: 'Externally blocked',
      entries: [
        ...pr((r) => !approvalHolds(r) && prExternallyBlocked(r)),
        ...iss(issueExternallyBlocked),
      ],
    },
    {
      key: 'approved',
      title: 'Approved',
      entries: pr((r) => approvalHolds(r)),
    },
  ]
}
