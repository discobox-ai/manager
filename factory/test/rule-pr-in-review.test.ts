import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prInReview, wantInReview } from '../src/rules/pr-in-review.ts'
import { BOT, pr, processCheck, review, world } from './helpers.ts'

const changes = (prs: ReturnType<typeof pr>[]) =>
  prInReview.run(world({ repo: { prs } })).map((a) => {
    assert.equal(a.kind, 'label')
    if (a.kind !== 'label') return ''
    return `#${a.target.number} ${[...a.add.map((l) => `+${l}`), ...a.remove.map((l) => `-${l}`)].join(' ')}`
  })

test('green, no conflict, Process check and a review of 90+ at its head: in review', () => {
  const p = pr({ number: 1 })
  p.comments = [processCheck(p), review(p)]
  assert.deepEqual(changes([p]), ['#1 +status/in-review'])
})

test('below 90 is not in review; an impasse is (owner, 2026-12-09)', () => {
  const p = pr({ number: 1 })
  p.comments = [processCheck(p), review(p, 85)]
  assert.deepEqual(changes([p]), [])
  assert.deepEqual(changes([{ ...p, labels: ['status/in-review'] }]), ['#1 -status/in-review'])
  const declared = {
    ...p,
    comments: [
      ...p.comments,
      {
        author: BOT,
        at: '2026-11-29T10:00:00Z',
        body: `**Response to merge score** at \`${p.headOid.slice(0, 7)}\`\n\nImpasse: out of scope`,
      },
    ],
  }
  assert.deepEqual(changes([declared]), ['#1 +status/in-review'])
  const flat = { ...p, comments: [processCheck(p), review(p, 70), review(p, 70), review(p, 69)] }
  assert.deepEqual(changes([flat]), ['#1 +status/in-review'])
  // Three rounds go to the owner whatever the scores, rising too (owner, 2026-12-15).
  const rising = { ...p, comments: [processCheck(p), review(p, 60), review(p, 75), review(p, 85)] }
  assert.deepEqual(changes([rising]), ['#1 +status/in-review'])
  const two = { ...p, comments: [processCheck(p), review(p, 60), review(p, 85)] }
  assert.deepEqual(changes([two]), [])
  const no = { ...p, comments: [processCheck(p)] }
  assert.deepEqual(changes([no]), [])
  // Held on purpose: flat scores are the hold, not an impasse.
  assert.deepEqual(changes([{ ...flat, labels: ['status/blocked'] }]), [])
  // Flat scores at older heads: the new head needs its own review first.
  const old = pr({ number: 1, headOid: 'fedcba9876543' })
  const pushed = {
    ...p,
    comments: [processCheck(p), review(old, 70), review(old, 70), review(old, 69)],
  }
  assert.deepEqual(changes([pushed]), [])
})

test('a question to the owner still open: not in review, whatever the score', () => {
  const p = pr({ number: 1, labels: ['status/needs-decision'] })
  p.comments = [processCheck(p), review(p)]
  assert.deepEqual(changes([p]), [])
})

test('a Process check for an older head does not count', () => {
  const p = pr({ number: 1, labels: ['status/in-review'] })
  p.comments = [processCheck(pr({ headOid: 'fedcba9' }))]
  assert.deepEqual(changes([p]), ['#1 -status/in-review'])
})

test('only the bot can post a Process check (anyone can type one)', () => {
  const p = pr({ number: 1 })
  p.comments = [processCheck(p, 'a-stranger')]
  assert.deepEqual(changes([p]), [])
})

test("a community-review box's Merge it at the head stands in for a Process check", () => {
  const p = pr({ number: 1, author: 'a-contributor' })
  p.comments = [
    {
      author: BOT,
      at: '',
      body: `**Community review: recommendation** at \`${p.headOid.slice(0, 7)}\`: **Merge it**`,
    },
    review(p),
  ]
  assert.deepEqual(changes([p]), ['#1 +status/in-review'])
})

test('a draft, a failed check or a conflict takes the label off', () => {
  const base = (n: number, o: Parameters<typeof pr>[0]) => {
    const p = pr({ number: n, labels: ['status/in-review'], ...o })
    p.comments = [processCheck(p)]
    return p
  }
  assert.deepEqual(
    changes([
      base(1, { isDraft: true }),
      base(2, { ci: 'FAILURE' }),
      base(3, { mergeable: 'CONFLICTING' }),
    ]),
    ['#1 -status/in-review', '#2 -status/in-review', '#3 -status/in-review'],
  )
})

test('pending checks or unknown mergeability leave the label as it is (a label change re-runs CI)', () => {
  assert.deepEqual(
    changes([
      pr({ number: 1, ci: 'PENDING', labels: ['status/in-review'] }),
      pr({ number: 2, mergeable: 'UNKNOWN', labels: ['status/in-review'] }),
      pr({ number: 3, ci: 'EXPECTED' }),
    ]),
    [],
  )
})

test('an ADR PR is in review with no Process check, even with a conflict (owner, 2026-11-20)', () => {
  const adr = pr({
    number: 1,
    mergeable: 'CONFLICTING',
    files: ['docs/adr/0009-x.md', 'docs/adr/README.md'],
  })
  adr.comments = [review(adr)]
  assert.deepEqual(changes([adr]), ['#1 +status/in-review'])
  assert.equal(wantInReview(adr, BOT).gate, "An ADR PR is green (a conflict doesn't matter)")
})

test('an ADR PR still needs green checks and to be out of draft', () => {
  const files = ['docs/adr/0009-x.md']
  assert.deepEqual(changes([pr({ number: 1, files, changedFiles: 1, ci: 'FAILURE' })]), [])
  assert.deepEqual(changes([pr({ number: 2, files, changedFiles: 1, isDraft: true })]), [])
})

test('a PR closing a type/adr issue with code in it is a code PR: its files decide (owner, 2026-12-11)', () => {
  const ft = pr({
    number: 1,
    files: ['docs/adr/0010-y.md', 'server/main.go'],
    changedFiles: 2,
    closes: [{ number: 5, state: 'OPEN', labels: ['type/adr'] }],
  })
  assert.deepEqual(changes([ft]), [], 'no Process check: not in review')
  ft.comments = [processCheck(ft), review(ft)]
  assert.deepEqual(changes([ft]), ['#1 +status/in-review'])
  ft.mergeable = 'CONFLICTING'
  ft.labels = ['status/in-review']
  assert.deepEqual(changes([ft]), ['#1 -status/in-review'], 'a conflict counts, unlike an ADR PR')
})

test('an ADR PR with over 30 files is not read as an ADR PR (only 30 files are read)', () => {
  const files = Array.from({ length: 30 }, (_, i) => `docs/adr/${i}.md`)
  assert.deepEqual(changes([pr({ number: 1, files, changedFiles: 31 })]), [])
})

test('only open PRs are labelled: every label targets an OPEN PR', () => {
  const p = pr({ number: 1 })
  p.comments = [processCheck(p)]
  for (const a of prInReview.run(world({ repo: { prs: [p] } }))) {
    assert.ok(a.kind === 'label' && a.target.type === 'pr' && a.target.state === 'OPEN')
  }
})
