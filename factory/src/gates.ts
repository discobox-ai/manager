// The docs/gates.md rows the factory's actions cite, by their Event column.
// A test checks every one is still a row there, so a renamed row fails CI
// instead of leaving a stale citation.
export const GATES = {
  adrPrGreen: "An ADR PR is green (a conflict doesn't matter)",
  implPrGreen: 'An implementation PR is green, with no conflict',
  conflict: 'A PR conflicts with its base',
  ciFailed: "A PR's CI fails and its worker is stopped",
  prMerges: 'A PR merges',
  finished: 'A finished worker',
  liveness: 'A worker stops or sits idle mid-job with no state tag',
  inProgressNoBox: 'An issue is `status/in-progress` but no box of yours holds it',
  newIssue: 'New issue, no `status/*` label, in a migrated repository',
  readySlot: '`status/ready` and a free slot',
  question: 'A worker stops on a question',
  triageVerdict: 'Triage verdict',
  sleepingEvent:
    "An event for a sleeping worker's PR or ADR (review, comment, failing check, a rebase it's due)",
  prInReviewReview: 'A PR is ready for review',
  prStatus: "An issue's waiting status changes and it has an open PR",
  scoreLow: "A PR's Merge score is below 90",
  processMissing: "A PR's Process check says missing at its head",
  processUnchecked: 'A ready PR has had no Process check for its head for 2 hours',
  blockedStale: 'An issue has sat `status/blocked` for 3 days',
  blockerDone: "A blocked issue's blockers have all closed or merged",
  sponsorCount: 'Once a day, after 16:00 UTC',
  load: 'Disk below `disk.minFreeGiB`, or load above `disk.maxLoad`',
  // Not rows of the table: the rules these follow live elsewhere.
  waitingExternal: 'docs/labels.md, status/waiting-external',
  longLived: 'workers, long-lived.md (start §3c)',
  skills: 'workers, long-lived.md, Keeping skills current',
  prMilestone: "github, A PR carries its issue's milestone",
  assign: 'docs/labels.md, Assigned only when asked',
  ownerAnswer: 'docs/labels.md, The owner answers by commenting',
  ciApproval: 'github, Community PRs, No CI approval',
  projectStatus: 'docs/labels.md, Status in the Factory project',
} as const

export type Gate = (typeof GATES)[keyof typeof GATES]
