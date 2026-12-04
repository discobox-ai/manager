import { ciApproval } from './ci-approval.ts'
import { ciFailed } from './ci-failed.ts'
import { conflict } from './conflict.ts'
import { designApproved } from './design-approved.ts'
import { finished } from './finished.ts'
import { liveness } from './liveness.ts'
import { longlived } from './longlived.ts'
import { needsInput } from './needs-input.ts'
import { ownerAnswer } from './owner-answer.ts'
import { ownerAttention } from './owner-attention.ts'
import { prInReview } from './pr-in-review.ts'
import { prMilestone } from './pr-milestone.ts'
import type { Rule } from './rule.ts'
import { skills } from './skills.ts'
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
  designApproved,
  ciFailed,
  longlived,
  skills,
  prInReview,
  prMilestone,
  ciApproval,
  needsInput,
  waitingExternal,
  ownerAnswer,
  ownerAttention,
  staleInProgress,
  liveness,
]

export type { Rule } from './rule.ts'
