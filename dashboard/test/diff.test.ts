import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { diffRows, foldRows } from '../app/filediff.ts'
import { fileKey, hunkKey } from '../app/reviewed.ts'

const lines = (n: number, change?: number) =>
  Array.from({ length: n }, (_, i) => (i === change ? `changed ${i}` : `line ${i}`)).join('\n') +
  '\n'

describe('diffRows', () => {
  it('numbers old and new lines', () => {
    const rows = diffRows('a.txt', 'a\nb\n', 'a\nc\n', false)
    assert.deepEqual(
      rows.map((r) => [r.t, r.o ?? null, r.n ?? null, r.html]),
      [
        ['ctx', 1, 1, 'a'],
        ['del', 2, null, 'b'],
        ['add', null, 2, 'c'],
      ],
    )
  })
  it('escapes the text it shows', () => {
    assert.equal(diffRows('a.txt', null, '<b>\n', false)[0]!.html, '&lt;b&gt;')
  })
})

describe('foldRows', () => {
  it('folds unchanged runs, keeping three lines around each change', () => {
    const chunks = foldRows(diffRows('a.txt', lines(40), lines(40, 20), false))
    const shown = chunks.filter((c) => !c.fold).flatMap((c) => c.rows)
    assert.equal(shown.filter((r) => r.t === 'ctx').length, 6)
    assert.equal(shown.filter((r) => r.t !== 'ctx').length, 2)
    assert.equal(chunks.flatMap((c) => c.rows).length, 41)
  })
})

describe('review keys', () => {
  it('follow the content, not the place', () => {
    const rows = diffRows('a.txt', 'a\n', 'b\n', false)
    assert.equal(hunkKey('a.txt', rows), hunkKey('a.txt', diffRows('a.txt', 'a\n', 'b\n', false)))
    assert.notEqual(
      hunkKey('a.txt', rows),
      hunkKey('a.txt', diffRows('a.txt', 'a\n', 'c\n', false)),
    )
    assert.notEqual(fileKey('a.txt', 'a', 'b'), fileKey('a.txt', 'a', 'c'))
  })
})
