import assert from 'node:assert/strict'
import { test } from 'node:test'
import { judge, waitingExternal } from '../src/rules/waiting-external.ts'
import { BOT, NOW, OWNER, waiting, world } from './helpers.ts'

const LABEL = 'status/waiting-external'
const labelled = (at: string) => [{ label: LABEL, at }]

test('a reply from the outside party after the label: the label comes off', () => {
  const i = waiting({
    labelEvents: labelled('2026-11-20T00:00:00Z'),
    comments: [{ author: 'a-reporter', at: '2026-11-21T00:00:00Z', body: 'here are the logs' }],
  })
  const acts = waitingExternal.run(world({ repo: { waiting: [i] } }))
  assert.equal(acts.length, 1)
  const a = acts[0]
  assert.ok(a?.kind === 'label')
  assert.deepEqual([a.target.type, a.add, a.remove], ['issue', [], [LABEL]])
})

test("the owner's or the bot's comments are not a reply", () => {
  const i = waiting({
    labelEvents: labelled('2026-11-20T00:00:00Z'),
    comments: [
      { author: BOT, at: '2026-11-20T00:01:00Z', body: '@a-reporter, could you share the log?' },
      { author: OWNER, at: '2026-11-22T00:00:00Z', body: 'any news?' },
    ],
  })
  assert.equal(judge(i, OWNER, BOT, NOW)?.kind, 'waiting')
})

test('30 days with no reply: close as not planned, addressed to whoever was asked', () => {
  const i = waiting({
    labelEvents: labelled('2026-10-20T00:00:00Z'),
    comments: [
      { author: BOT, at: '2026-10-19T12:00:00Z', body: '@someone-else, could you try main?' },
    ],
  })
  const acts = waitingExternal.run(world({ repo: { waiting: [i] } }))
  const a = acts[0]
  assert.ok(a?.kind === 'closeIssue')
  assert.equal(a.reason, 'not_planned')
  assert.match(a.comment, /^@someone-else, closing this for now/)
})

test('closing with nobody asked addresses the author', () => {
  const i = waiting({ labelEvents: labelled('2026-10-01T00:00:00Z') })
  const v = judge(i, OWNER, BOT, NOW)
  assert.deepEqual(v, { kind: 'closed', age: 59, who: ['a-reporter'] })
})

test('unasked: nobody @-mentioned them since the label (owner, 2026-11-24)', () => {
  const i = waiting({
    labelEvents: labelled('2026-11-25T00:00:00Z'),
    comments: [
      { author: BOT, at: '2026-11-25T00:00:00Z', body: 'Waiting on the reporter for logs.' },
    ],
  })
  const acts = waitingExternal.run(world({ repo: { waiting: [i] } }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
})

test('the asking comment may come the day before the label; an older one does not count', () => {
  const ask = { author: BOT, body: '@a-reporter, could you share it?' }
  const day = waiting({
    labelEvents: labelled('2026-11-25T00:00:00Z'),
    comments: [{ ...ask, at: '2026-11-24T06:00:00Z' }],
  })
  assert.equal(judge(day, OWNER, BOT, NOW)?.kind, 'waiting')
  const old = waiting({
    labelEvents: labelled('2026-11-25T00:00:00Z'),
    comments: [{ ...ask, at: '2026-11-20T06:00:00Z' }],
  })
  assert.equal(judge(old, OWNER, BOT, NOW)?.kind, 'unasked')
})

test('mentions of the owner, the bot or in code do not count as asking', () => {
  const i = waiting({
    labelEvents: labelled('2026-11-25T00:00:00Z'),
    comments: [
      {
        author: BOT,
        at: '2026-11-25T00:00:00Z',
        body: `@${OWNER} see \`@a-reporter\` and a/@path`,
      },
    ],
  })
  assert.equal(judge(i, OWNER, BOT, NOW)?.kind, 'unasked')
})

test('the latest label event counts (relabelled after a reply)', () => {
  const i = waiting({
    labelEvents: [
      { label: LABEL, at: '2026-09-01T00:00:00Z' },
      { label: LABEL, at: '2026-11-28T00:00:00Z' },
    ],
    comments: [
      { author: 'a-reporter', at: '2026-09-02T00:00:00Z', body: 'old reply' },
      { author: BOT, at: '2026-11-28T00:00:00Z', body: '@a-reporter, one more thing?' },
    ],
  })
  assert.deepEqual(judge(i, OWNER, BOT, NOW), { kind: 'waiting', age: 1 })
})
