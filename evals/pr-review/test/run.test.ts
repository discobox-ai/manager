import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Ask } from '../src/claude.ts'
import { claudeArgs, pool } from '../src/claude.ts'
import { GRADERS, checkResult } from '../src/graders.ts'
import type { Body } from '../src/prepare.ts'
import { bodyAt, issuesNamed, titleAt } from '../src/prepare.ts'
import { runGrader } from '../src/run.ts'
import { aCase, result } from './helpers.ts'

const edit = (editedAt: string, diff: string) => ({ editedAt, diff })
const body = (...nodes: { editedAt: string; diff: string }[]) => ({
  title: 't',
  body: 'now',
  createdAt: '2026-12-01T00:00:00Z',
  userContentEdits: { pageInfo: { hasNextPage: false }, nodes },
  timelineItems: { nodes: [] },
})

test('text is read as it stood at the time, whatever order the edits come in', () => {
  const b = body(
    edit('2026-12-05T00:00:00Z', 'third'),
    edit('2026-12-01T00:00:00Z', 'first'),
    edit('2026-12-03T00:00:00Z', 'second'),
  )
  assert.equal(bodyAt(b, '2026-12-04T00:00:00Z'), 'second')
  assert.equal(bodyAt(b, '2026-12-09T00:00:00Z'), 'third')
  assert.equal(bodyAt(body(), '2026-12-04T00:00:00Z'), 'now')
})

test('text that did not exist yet, or is not known, is never filled in from today', () => {
  assert.equal(bodyAt(body(), '2026-11-01T00:00:00Z'), null)
  assert.equal(bodyAt(body(edit('2026-12-05T00:00:00Z', 'late')), '2026-12-04T00:00:00Z'), null)
})

test('on a real PR, GitHub gives the whole text of each edit', () => {
  // PR 2665 as GitHub returned it, without the lines that name a box or a session.
  const path = join(import.meta.dirname, 'fixtures/pr-2665.json')
  const pr = JSON.parse(readFileSync(path, 'utf8')) as Body
  const first = bodyAt(pr, '2026-12-21T05:30:00Z')
  const last = bodyAt(pr, '2026-12-21T06:27:57Z')
  assert.equal(last, pr.body)
  assert.notEqual(first, last)
  for (const text of [first, last])
    assert.match(text ?? '', /^After its reads stop, [^]*## Evidence/)
})

test('text whose edits are past the first page is refused, not guessed', () => {
  const late = body(edit('2026-12-05T00:00:00Z', 'late'))
  const more = {
    ...late,
    userContentEdits: { ...late.userContentEdits, pageInfo: { hasNextPage: true } },
  }
  assert.throws(() => bodyAt(more, '2026-12-04T00:00:00Z'), /more than 100 times/)
  assert.equal(bodyAt(more, '2026-12-06T00:00:00Z'), 'late')
})

test('a title is read as it stood before a later rename', () => {
  const renamed = {
    ...body(),
    title: 'third',
    timelineItems: {
      nodes: [
        { createdAt: '2026-12-03T00:00:00Z', previousTitle: 'first' },
        { createdAt: '2026-12-05T00:00:00Z', previousTitle: 'second' },
      ],
    },
  }
  assert.equal(titleAt(renamed, '2026-12-02T00:00:00Z'), 'first')
  assert.equal(titleAt(renamed, '2026-12-04T00:00:00Z'), 'second')
  assert.equal(titleAt(renamed, '2026-12-06T00:00:00Z'), 'third')
})

test('the issues a description names', () => {
  assert.deepEqual(
    issuesNamed('Closes #12, part of #7.\nFixes #12. See #99, and vm closes other/repo#5'),
    [12, 7],
  )
})

test('an issue can be named with its repository or its full URL, and another repository is left out', () => {
  const url = (repo: string, n: number) => `https://github.com/${repo}/issues/${n}`
  assert.deepEqual(
    issuesNamed(
      `Closes discobox-ai/discobox#12. Part of ${url('discobox-ai/discobox', 7)}.\n` +
        `Fixes: Discobox-AI/Discobox#8, closes discobox-ai/vm#9, resolves ${url('other/repo', 5)}`,
    ),
    [12, 7, 8],
  )
  assert.deepEqual(issuesNamed('Closes #2784\nFound on the way and filed: #2788'), [2784])
})

test('a reviewer gets file tools for its folder only, and no shell or web', () => {
  const args = claudeArgs({
    prompt: '',
    schema: {},
    model: 'opus',
    effort: 'high',
    cwd: '/x',
    files: true,
  })
  for (const a of ['--restricted', '--safe-mode', '--strict-mcp-config'])
    assert.ok(args.includes(a), a)
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob')
  assert.ok(!args.includes('--add-dir'))
  const none = claudeArgs({
    prompt: '',
    schema: {},
    model: 'opus',
    effort: 'high',
    cwd: '/x',
    files: false,
  })
  assert.equal(none[none.indexOf('--tools') + 1], '')
})

test('a total above its criteria is refused; one lowered by a cap is not', () => {
  assert.equal(checkResult(GRADERS.review, result(59)).total, 59)
  assert.throws(
    () =>
      checkResult(GRADERS.review, {
        ...result(95),
        criteria: { ...result(95).criteria, tests: 5 },
      }),
    /more than its criteria/,
  )
  assert.throws(
    () => checkResult(GRADERS.review, { ...result(95), criteria: {} }),
    /no complete score/,
  )
  const { findings, questions, setAside, notChecked } = result(0)
  assert.ok(checkResult(GRADERS.process, { findings, questions, setAside, notChecked }))
})

test('a run reads each case the times asked, and keeps going past a failure', async () => {
  const asked: Ask[] = []
  const r = await runGrader(GRADERS.review, [aCase(1), aCase(2)], {
    repeat: 2,
    concurrency: 3,
    model: 'opus',
    now: new Date('2027-01-02T00:00:00Z'),
    prepare: (c) => Promise.resolve(`/prepared/${c.id}`),
    log: () => {},
    ask: (a) => {
      asked.push(a)
      if (a.cwd.endsWith('2-aaaaaaa')) return Promise.reject(new Error('no answer'))
      return Promise.resolve({ value: result(92, 1), models: ['m'], costUsd: 1, seconds: 2 })
    },
  })
  assert.deepEqual(
    r.attempts.map((a) => [a.id, a.result?.total, a.error]),
    [
      ['1-aaaaaaa.1', 92, undefined],
      ['1-aaaaaaa.2', 92, undefined],
      ['2-aaaaaaa.1', undefined, 'no answer'],
      ['2-aaaaaaa.2', undefined, 'no answer'],
    ],
  )
  assert.ok(asked.every((a) => a.files && a.cwd.startsWith('/prepared/')))
})

test('pool keeps order and its limit', async () => {
  let now = 0
  let most = 0
  const out = await pool([30, 10, 20, 5], 2, async (ms) => {
    most = Math.max(most, ++now)
    await new Promise((r) => setTimeout(r, ms))
    now--
    return ms
  })
  assert.deepEqual(
    out.map((s) => s.status === 'fulfilled' && s.value),
    [30, 10, 20, 5],
  )
  assert.equal(most, 2)
})

test('pool finishes the other items when one fails', async () => {
  const out = await pool([1, 2, 3], 1, (n) =>
    n === 1 ? Promise.reject(new Error('x')) : Promise.resolve(n),
  )
  assert.deepEqual(
    out.map((s) => s.status),
    ['rejected', 'fulfilled', 'fulfilled'],
  )
})
