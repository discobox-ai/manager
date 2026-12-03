import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { checkIssue, checkReport } from '../pipeline/shape.ts'

describe('checkReport', () => {
  it('refuses a reply with no summary', () => {
    assert.equal(checkReport({ files: [] }), null)
    assert.equal(checkReport('not an object'), null)
  })
  it('defaults what the page can do without, and drops malformed entries', () => {
    const r = checkReport({
      summary: 'S',
      files: [{ path: 'a', role: 'key' }, { path: 'b', role: 'odd' }, 'x'],
    })!
    assert.deepEqual(r.files, [{ path: 'a', role: 'key', why: '' }])
    assert.deepEqual(r.signatureNotes, [])
  })
})

describe('checkIssue', () => {
  const summary = [{ label: 'Question', text: 'q' }]
  it('keeps a decision that holds together, with the recommendation in range', () => {
    const i = checkIssue({
      summary,
      decision: {
        question: 'q?',
        options: [
          { title: 'a', detail: 'x' },
          { title: 'b', detail: 'y' },
        ],
        recommended: 7,
      },
    })!
    assert.equal(i.decision.recommended, 0)
    assert.equal(i.decision.options.length, 2)
  })
  it('drops a card that does not', () => {
    assert.equal(
      checkIssue({ summary, decision: { question: 'q?', options: [{ title: 'a' }] } })!.decision,
      undefined,
    )
    assert.equal(checkIssue({ summary, input: { question: 'q?', drafts: [] } })!.input, undefined)
  })
})
