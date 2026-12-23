import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownerAnswer } from '../src/rules/owner-answer.ts'
import { BOT, OWNER, config, issue, world } from './helpers.ts'

const ev = (label: string, at: string) => ({ label, at })
const subjects = (w: Parameters<typeof ownerAnswer.run>[0]) =>
  ownerAnswer.run(w).map((a) => (a.kind === 'flag' ? a.subject : a.kind))

test('an owner comment newer than needs-decision is flagged for the loop', () => {
  const w = world({
    repo: {
      issues: [
        issue({
          number: 1434,
          labels: ['status/needs-decision'],
          labelEvents: [ev('status/needs-decision', '2026-11-20T00:00:00Z')],
          comments: [
            { author: OWNER, at: '2026-11-19T00:00:00Z' },
            { author: 'ibuildthecloud-bot', at: '2026-11-23T00:00:00Z' },
            { author: OWNER, at: '2026-12-01T13:49:55Z' },
          ],
        }),
      ],
    },
  })
  const [a] = ownerAnswer.run(w)
  assert.equal(a?.kind, 'flag')
  assert.match(a?.kind === 'flag' ? a.what : '', /2026-12-01T13:49:55Z/)
})

test('an owner comment on a needs-input issue is flagged too', () => {
  const w = world({
    repo: {
      issues: [
        issue({
          number: 7,
          labels: ['status/needs-input'],
          labelEvents: [ev('status/needs-input', '2026-11-30T00:00:00Z')],
          comments: [{ author: OWNER, at: '2026-12-01T09:00:00Z' }],
        }),
      ],
    },
  })
  assert.equal(ownerAnswer.run(w).length, 1)
})

test('no flag before the owner answers, once the loop moved it on, or off needs-decision; replied to but never moved, flagged again (co-owner, 2026-12-23)', () => {
  const w = world({
    repo: {
      issues: [
        issue({
          number: 1,
          labels: ['status/needs-decision'],
          labelEvents: [ev('status/needs-decision', '2026-11-20T00:00:00Z')],
          comments: [
            { author: OWNER, at: '2026-11-19T00:00:00Z' },
            { author: 'someone', at: '2026-11-21T00:00:00Z' },
          ],
        }),
        issue({
          number: 2,
          labels: ['status/needs-decision'],
          labelEvents: [ev('status/needs-decision', '2026-12-01T14:00:00Z')],
          comments: [{ author: OWNER, at: '2026-12-01T13:49:55Z' }],
        }),
        issue({
          number: 4,
          labels: ['status/needs-input'],
          labelEvents: [ev('status/needs-input', '2026-11-18T00:00:00Z')],
          comments: [
            { author: OWNER, at: '2026-11-20T19:04:39Z' },
            { author: BOT, at: '2026-11-30T20:56:10Z' },
          ],
        }),
        issue({
          number: 3,
          labels: ['status/ready'],
          labelEvents: [ev('status/ready', '2026-11-20T00:00:00Z')],
          comments: [{ author: OWNER, at: '2026-12-01T13:49:55Z' }],
        }),
      ],
    },
  })
  // #4: the bot replied after the owner's answer, but it is still Needs input.
  const acts = ownerAnswer.run(w)
  assert.deepEqual(subjects(w), ['app#4'])
  assert.match(acts[0]?.kind === 'flag' ? acts[0].what : '', /still needs-input/)
})

test("a co-owner's comment counts as the owner's; anyone else's doesn't (owner, 2026-12-10)", () => {
  const w = (author: string) =>
    world({
      config: config((c) => (c.coOwners = [{ login: 'a-co-owner', id: 1 }])),
      repo: {
        issues: [
          issue({
            number: 7,
            labels: ['status/needs-decision'],
            labelEvents: [ev('status/needs-decision', '2026-11-20T00:00:00Z')],
            comments: [{ author, at: '2026-12-01T00:00:00Z' }],
          }),
        ],
      },
    })
  assert.equal(ownerAnswer.run(w('a-co-owner'))[0]?.kind, 'flag')
  assert.deepEqual(ownerAnswer.run(w('someone-else')), [])
})
