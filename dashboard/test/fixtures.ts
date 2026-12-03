// Small builders for the shapes the pipeline writes, with only what a test
// sets differing from an open, green, in-review PR.
import type { PrStatus, Report, WaitingIssue } from '../app/data.ts'

export function status(over: Partial<PrStatus> = {}): PrStatus {
  return {
    collectedAt: '2026-12-01T00:00:00Z',
    merged: false,
    mergedAt: null,
    mergedBy: null,
    closed: false,
    draft: false,
    mergeable: true,
    mergeableState: 'clean',
    checks: [{ name: 'ci', state: 'success', url: '' }],
    review: 'none',
    approvedBy: [],
    changesBy: [],
    requestedReviewers: [],
    labels: ['status/in-review'],
    ...over,
  }
}

export function report(over: Partial<Report> = {}, st: Partial<PrStatus> = {}): Report {
  return {
    commits: [],
    url: 'https://github.com/o/r/pull/1',
    repo: 'o/r',
    number: 1,
    title: 'fix: a thing',
    body: '',
    author: 'someone',
    state: 'open',
    draft: false,
    baseRef: 'main',
    headSha: 'head1',
    additions: 1,
    deletions: 1,
    createdAt: '2026-12-01T00:00:00Z',
    files: [],
    analysis: { meta: { generatedAt: '' } } as Report['analysis'],
    status: status(st),
    timeline: [],
    conversation: [],
    ...over,
  }
}

export function issue(labels: string[], over: Partial<WaitingIssue> = {}): WaitingIssue {
  return {
    repo: 'o/r',
    number: 2,
    title: 'a question',
    url: 'https://github.com/o/r/issues/2',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    author: 'someone',
    body: '',
    labels: labels.map((name) => ({ name, color: '' })),
    comments: [],
    timeline: [],
    analysis: null,
    ...over,
  }
}
