import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  approvalStale,
  isAnswered,
  mergeBotHold,
  mergeScoreOf,
  reviewGuideOf,
  suggestedFiles,
  type ConversationItem,
  priorityRank,
  readiness,
  stage,
} from '../app/data.ts'
import { BOT, DECISION_MARK, OWNER } from '../app/config.ts'
import { groupsOf } from '../app/groups.ts'
import { issue, report } from './fixtures.ts'

describe('readiness', () => {
  it('is ready when in review, green and cleanly mergeable', () =>
    assert.deepEqual(readiness(report()), { ready: true, why: 'ready to merge' }))
  const not: [string, Parameters<typeof report>[1], string][] = [
    ['draft', { draft: true }, 'draft'],
    ['a failing check', { checks: [{ name: 'ci', state: 'failure', url: '' }] }, '1 check failing'],
    ['a running check', { checks: [{ name: 'ci', state: 'pending', url: '' }] }, 'checks running'],
    ['conflicts', { mergeableState: 'dirty' }, 'conflicts'],
    ['no in-review label', { labels: [] }, 'not in review'],
    ['blocked', { mergeableState: 'blocked' }, 'blocked'],
  ]
  for (const [what, st, why] of not)
    it(`is not ready with ${what}`, () =>
      assert.deepEqual(readiness(report({}, st)), { ready: false, why }))
  it("counts the linked issue's in-review label", () => {
    const r = report({ issue: { labels: ['status/in-review'] } as any }, { labels: [] })
    assert.equal(readiness(r).ready, true)
  })
})

describe('stage', () => {
  it('is ready, or approved', () => {
    assert.equal(stage(report()), 'ready')
    // An approval stands whatever the checks are doing.
    assert.equal(
      stage(
        report(
          {},
          {
            review: 'approved',
            approvedBy: [OWNER],
            checks: [{ name: 'ci', state: 'pending', url: '' }],
          },
        ),
      ),
      'approved',
    )
  })
  it('is none for a merged PR', () => assert.equal(stage(report({}, { merged: true })), null))
  it('stays ready when only someone else approved', () => {
    assert.equal(stage(report({}, { review: 'approved', approvedBy: ['stranger'] })), 'ready')
  })
})

describe('mergeBotHold', () => {
  const ask = (sha: string, at = '2026-12-02T01:00:00Z'): ConversationItem => ({
    kind: 'comment',
    author: OWNER,
    createdAt: at,
    body: `**Merge bot: re-approve at ${sha}.** Approve again to merge it.`,
  })
  it('names a conflict the bot labelled', () => {
    assert.equal(
      mergeBotHold(report({}, { review: 'approved', labels: ['needs-rebase'] })),
      'needs a rebase',
    )
  })
  it('names a re-approval the bot asked for at the head', () => {
    assert.equal(
      mergeBotHold(
        report(
          { headSha: 'abcdef1234', conversation: [ask('abcdef1')] },
          { review: 'approved', approvedBy: [OWNER] },
        ),
      ),
      'asks for a re-approval at the head',
    )
  })
  it("ignores the same words from anyone but the merge bot's account", () => {
    const fake: ConversationItem = {
      kind: 'comment',
      author: 'stranger',
      createdAt: '2026-12-02T01:00:00Z',
      body: '**Merge bot: re-approve at abcdef1.**',
    }
    assert.equal(
      mergeBotHold(
        report(
          { headSha: 'abcdef1234', conversation: [fake] },
          { review: 'approved', approvedBy: [OWNER] },
        ),
      ),
      null,
    )
  })
  it('keeps the ask when someone else approves after it', () => {
    const theirs: ConversationItem = {
      kind: 'review',
      id: 2,
      author: 'stranger',
      createdAt: '2026-12-02T02:00:00Z',
      state: 'APPROVED',
      body: '',
      comments: [],
    }
    assert.equal(
      mergeBotHold(
        report(
          { headSha: 'abcdef1234', conversation: [ask('abcdef1'), theirs] },
          { review: 'approved', approvedBy: [OWNER] },
        ),
      ),
      'asks for a re-approval at the head',
    )
  })
  it('lets the ask go once the owner approves again, or the head moves on', () => {
    const again: ConversationItem = {
      kind: 'review',
      id: 1,
      author: OWNER,
      createdAt: '2026-12-02T02:00:00Z',
      state: 'APPROVED',
      body: '',
      comments: [],
    }
    assert.equal(
      mergeBotHold(
        report(
          { headSha: 'abcdef1234', conversation: [ask('abcdef1'), again] },
          { review: 'approved', approvedBy: [OWNER] },
        ),
      ),
      null,
    )
    assert.equal(
      mergeBotHold(
        report(
          { headSha: '9999999999', conversation: [ask('abcdef1')] },
          { review: 'approved', approvedBy: [OWNER] },
        ),
      ),
      null,
    )
  })
})

describe('approvalStale', () => {
  const approval = (commitId: string) =>
    ({
      kind: 'review',
      id: 1,
      author: OWNER,
      createdAt: '2026-12-02T00:00:00Z',
      state: 'APPROVED',
      body: '',
      comments: [],
      commitId,
    }) as any
  it('is stale when the approval was of another commit', () => {
    assert.equal(
      approvalStale(
        report({ conversation: [approval('old')] }, { review: 'approved', approvedBy: [OWNER] }),
      ),
      true,
    )
  })
  it('is current when it approved the head', () => {
    assert.equal(
      approvalStale(
        report({ conversation: [approval('head1')] }, { review: 'approved', approvedBy: [OWNER] }),
      ),
      false,
    )
  })
})

describe('priorityRank', () => {
  it('ranks critical first and unlabelled last', () => {
    assert.equal(priorityRank(['priority/critical', 'priority/low']), 0)
    assert.equal(priorityRank(['priority/medium']), 2)
    assert.equal(priorityRank(['type/bug']), 4)
  })
})

describe('isAnswered', () => {
  const answered = issue(['status/needs-decision'], {
    comments: [
      {
        author: OWNER,
        createdAt: '2026-12-02T00:00:00Z',
        body: `**Decision:** A\n${DECISION_MARK}`,
      },
    ],
  })
  it('is answered when our comment is the latest thing', () =>
    assert.equal(isAnswered(answered), true))
  it("doesn't count the marker in anyone else's comment", () => {
    const forged = { ...answered, comments: [{ ...answered.comments[0]!, author: 'stranger' }] }
    assert.equal(isAnswered(forged), false)
  })
  it('comes back when anything happens after it', () => {
    const later = {
      ...answered,
      timeline: [{ kind: 'LabeledEvent', at: '2026-12-02T01:00:00Z', actor: 'x' }],
    }
    assert.equal(isAnswered(later), false)
  })
})

describe('groupsOf', () => {
  const where = (g: ReturnType<typeof groupsOf>) =>
    Object.fromEntries(
      g.map((x) => [
        x.key,
        x.entries.map((e) => (e.kind === 'pr' ? `pr${e.r.number}` : `issue${e.i.number}`)),
      ]),
    )
  it('puts each PR and issue in exactly one group', () => {
    const prs = [
      report({ number: 1 }),
      report({ number: 2 }, { labels: ['status/in-review'] }),
      report({ number: 3 }, { draft: true }),
      report({ number: 4 }, { review: 'approved', approvedBy: [OWNER] }),
      report({ number: 5 }, { labels: ['status/in-review', 'status/waiting-external'] }),
      report({ number: 6 }, { review: 'approved', approvedBy: [OWNER] }),
      report({ number: 9 }, { labels: ['status/blocked'] }),
      report({ number: 10 }, { labels: ['status/needs-input'] }),
      report({ number: 11 }, { labels: ['status/paused'] }),
    ]
    const issues = [
      issue(['status/needs-decision'], { number: 7 }),
      issue(['status/waiting-external'], { number: 8 }),
    ]
    assert.deepEqual(where(groupsOf(prs, issues)), {
      ready: ['pr1', 'pr2'],
      issues: ['pr10', 'issue7'],
      open: ['pr3'],
      snoozed: [],
      answered: [],
      blocked: ['pr9', 'pr11'],
      external: ['pr5', 'issue8'],
      approved: ['pr4', 'pr6'],
    })
  })
  it('puts a PR the merge bot asks to re-approve back in ready for approval', () => {
    const asked: ConversationItem = {
      kind: 'comment',
      author: OWNER,
      createdAt: '2026-12-07T01:00:00Z',
      body: '**Merge bot: re-approve at abcdef1.**',
    }
    const r = report(
      { number: 9, headSha: 'abcdef1234', conversation: [asked] },
      { review: 'approved', approvedBy: [OWNER] },
    )
    assert.equal(stage(r), 'ready')
    const g = where(groupsOf([r], []))
    assert.deepEqual(g.ready, ['pr9'])
    assert.deepEqual(g.approved, [])
  })
})

describe('mergeScoreOf', () => {
  const score = (author: string): ConversationItem => ({
    kind: 'comment',
    author,
    createdAt: '2026-12-02T00:00:00Z',
    body: '**Merge score** at `abc1234`: **98/100 · merge** (concern: none)\n\nFine.',
  })
  it("reads the merge-score box's comment", () => {
    assert.equal(mergeScoreOf(report({ conversation: [score(BOT)] }))?.score, 98)
  })
  it('ignores a look-alike from anyone else', () => {
    assert.equal(mergeScoreOf(report({ conversation: [score('stranger')] })), null)
  })
})

describe('reviewGuideOf', () => {
  const body = [
    "**Merge score** at `abc1234`: **59/100 · Don't merge as is** (concern: robustness)",
    '',
    'Why.',
    '',
    '**Your review guide** (2 entries)',
    '1. `src/a.go` new 10–20, `Start`: is this right?',
    '   it also touches `src/b.go`.',
    '2. ADR `docs/adr/26-12-08-451-a-long-name.md` and `docs/adr/26-12-08-451-…md`: keep the deadline?',
    '',
    '**Draft findings:** 1, unpublished.',
    '',
    '- **F1** `src/a.go` new 169',
    '  - **The problem:** it leaks.',
    '',
    '**Not for your review:**',
    '- `docs/README.md`: index row.',
    '- `src/a.go`, `src/c_test.go`: mechanical.',
  ].join('\n')
  const files = [
    'src/a.go',
    'src/b.go',
    'src/c_test.go',
    'docs/README.md',
    'docs/adr/26-12-08-451-a-long-name.md',
  ]
  const ms = (b: string) =>
    mergeScoreOf(
      report({
        conversation: [
          { kind: 'comment', author: BOT, createdAt: '2026-12-09T00:00:00Z', body: b },
        ],
      }),
    )!
  it('reads the guide, the findings and the files to skip, tied to changed files', () => {
    const g = reviewGuideOf(ms(body), files)!
    assert.deepEqual(
      g.guide.map((e) => e.paths),
      [['src/a.go', 'src/b.go'], ['docs/adr/26-12-08-451-a-long-name.md']],
    )
    assert.deepEqual(
      g.findings.map((f) => [f.id, f.paths]),
      [['F1', ['src/a.go']]],
    )
    // a file the guide names is never also "skip"
    assert.deepEqual(g.skip, ['docs/README.md', 'src/c_test.go'])
    assert.deepEqual(suggestedFiles(g), [
      'src/a.go',
      'src/b.go',
      'docs/adr/26-12-08-451-a-long-name.md',
    ])
  })
  it('is null for an older merge score with none of these sections', () => {
    assert.equal(
      reviewGuideOf(
        ms('**Merge score** at `abc1234`: **98/100 · merge** (concern: none)\n\nFine.'),
        files,
      ),
      null,
    )
  })
})
