import { ciApproval } from './ci-approval.ts'
import { blockedStale } from './blocked-stale.ts'
import { blockerDone } from './blocker-done.ts'
import { ciFailed } from './ci-failed.ts'
import { conflict } from './conflict.ts'
import { finished } from './finished.ts'
import { liveness } from './liveness.ts'
import { longlived } from './longlived.ts'
import { needsInput } from './needs-input.ts'
import { ownerAnswer } from './owner-answer.ts'
import { ownerPrComment } from './owner-pr-comment.ts'
import { prInReview } from './pr-in-review.ts'
import { prMilestone } from './pr-milestone.ts'
import { prReview } from './pr-review.ts'
import { prStatus } from './pr-status.ts'
import { projectSync } from './project-sync.ts'
import { readyLaunch } from './ready-launch.ts'
import { processMissing } from './process-missing.ts'
import { processUnchecked } from './process-unchecked.ts'
import type { Rule } from './rule.ts'
import { scoreLow } from './score-low.ts'
import { skills } from './skills.ts'
import { sponsorCount } from './sponsor-count.ts'
import { staleInProgress } from './stale-in-progress.ts'
import { stuckDrafts } from './stuck-drafts.ts'
import { triageVerdict } from './triage-verdict.ts'
import { waitingExternal } from './waiting-external.ts'

/**
 * The heartbeat's rules, in the order they run. A box gets at most one wake
 * per run, the first rule's, and none if a rule retires it.
 */
export const RULES: readonly Rule[] = [
  finished,
  triageVerdict,
  stuckDrafts,
  conflict,
  ciFailed,
  processMissing,
  scoreLow,
  ownerPrComment,
  longlived,
  skills,
  prInReview,
  prStatus,
  prReview,
  readyLaunch,
  prMilestone,
  ciApproval,
  needsInput,
  waitingExternal,
  ownerAnswer,
  staleInProgress,
  processUnchecked,
  blockerDone,
  blockedStale,
  sponsorCount,
  liveness,
  // A status another rule sets this run wins over its sync (routeStatus).
  projectSync,
]

export type { Rule } from './rule.ts'
