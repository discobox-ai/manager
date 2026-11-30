// The manager's label set (docs/labels.md is the human doc; a test checks
// every label its tables name is here). `factory labels` creates and updates
// them; the triage-verdict rule and `launch next` read the groups.
// Colors and descriptions as in discobox-ai/discobox (2026-11-04, 2026-11-30).

export type LabelSpec = { name: string; color: string; description: string }

export const LABELS: readonly LabelSpec[] = [
  {
    name: 'status/triaged',
    color: '0e8a16',
    description: 'Scoped and labelled, waiting for priority or a slot',
  },
  {
    name: 'status/needs-decision',
    color: '0e8a16',
    description: 'The owner has to decide something before work starts',
  },
  {
    name: 'status/needs-input',
    color: '0e8a16',
    description: 'Its worker is waiting on the owner in the box',
  },
  { name: 'status/ready', color: '0e8a16', description: 'Go: the next free worker takes it' },
  { name: 'status/in-progress', color: '0e8a16', description: 'A worker is on it' },
  {
    name: 'status/in-review',
    color: '0e8a16',
    description:
      'Its PR is green, waiting for the owner; on a PR: ready for the owner to review now',
  },
  {
    name: 'status/blocked',
    color: '0e8a16',
    description: 'Waiting on something specific; a comment says what, with a link',
  },
  {
    name: 'status/paused',
    color: 'c5def5',
    description: 'Parked on purpose, not now; a comment says why and what resumes it',
  },
  {
    name: 'status/waiting-external',
    color: 'c5def5',
    description: 'Waiting on someone outside the project. Closes after 30 days with no reply',
  },
  {
    name: 'community',
    color: '0e8a16',
    description: 'A PR from outside the team, in the community review lane',
  },
  {
    name: 'needs-ci-approval',
    color: 'fbca04',
    description: 'Community PR: its workflow run waits on the owner to Approve and run',
  },
  {
    name: 'no-automerge',
    color: 'b60205',
    description: 'The merge gate leaves this PR alone: the owner reviews and merges it',
  },
  {
    name: 'needs-rebase',
    color: 'd93f0b',
    description: 'The merge queue needs its worker to rebase it',
  },
  {
    name: 'auto-merged',
    color: '5319e7',
    description: 'Merged by the merge-gate box with the owner credential; audit me',
  },
  {
    name: 'adr-fast-track',
    color: '5319e7',
    description:
      'On an issue: its ADR and implementation go in one PR; the PR needs design-approved too',
  },
  {
    name: 'design-approved',
    color: '0e8a16',
    description: 'On a PR: the owner approved the design (ADR) of an adr-fast-track issue',
  },
  {
    name: 'tracking',
    color: 'bfdadc',
    description: 'Tracks other issues or owner steps; no worker is started for it',
  },
  { name: 'type/bug', color: '1d4ed8', description: 'Behaviour is wrong' },
  { name: 'type/feature', color: '1d4ed8', description: 'New behaviour' },
  { name: 'type/adr', color: '1d4ed8', description: 'The issue is a design decision' },
  { name: 'type/flake', color: '1d4ed8', description: 'A test fails intermittently' },
  { name: 'type/chore', color: '1d4ed8', description: 'Cleanup, docs, build, no behaviour change' },
  {
    name: 'priority/critical',
    color: 'b60205',
    description: 'Security or credential exposure, data loss, or unusable for everyone',
  },
  {
    name: 'priority/high',
    color: 'd93f0b',
    description: 'A core flow broken for some users, or a regression in a release',
  },
  {
    name: 'priority/medium',
    color: 'fbca04',
    description: 'Broken with a workaround, or a clearly wanted enhancement',
  },
  { name: 'priority/low', color: 'c2e0c6', description: 'Polish, rare edge cases, nice-to-haves' },
  {
    name: 'platform/macos',
    color: '555555',
    description: 'Only happens on macOS; needs a macOS agent to reproduce and fix',
  },
  {
    name: 'platform/windows',
    color: '0078d6',
    description: 'Only happens on Windows; needs a Windows agent to reproduce and fix',
  },
]

const group = (prefix: string): string[] =>
  LABELS.map((l) => l.name).filter((n) => n.startsWith(prefix))

/** The labels that make a repository migrated (docs/labels.md, Migration). */
export const STATUS_LABELS: string[] = group('status/')
export const TYPE_LABELS: string[] = group('type/')
/** Highest first. */
export const PRIORITY_LABELS: string[] = group('priority/')

/**
 * An umbrella issue (a release status issue, a track's epic): it tracks
 * other issues or owner steps, and no worker can deliver it (owner,
 * 2026-11-30). Never triaged or started by launch next.
 */
export const TRACKING = 'tracking'
