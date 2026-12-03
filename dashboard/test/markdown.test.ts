import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { renderAdr } from '../app/adr.ts'
import { renderMarkdown } from '../app/markdown.ts'

const ctx = { repo: 'o/r', sha: 'abc123' }

describe('renderMarkdown sanitises untrusted text', () => {
  const html = (src: string) => renderMarkdown(src, ctx)
  it('drops scripts and event handlers', () => {
    const out = html(
      'hi <script>alert(1)</script> <img src="https://x/y.png" onerror="alert(2)"> <a href="https://x" onclick="alert(3)">x</a>',
    )
    assert.doesNotMatch(out, /<script|onerror|onclick|alert\(/)
    assert.match(out, /<img src="https:\/\/x\/y.png"/)
  })
  it('drops javascript: and data: URLs', () => {
    const out = html(
      '[a](javascript:alert(1)) <img src="data:image/png;base64,AAAA"> <a href="data:text/html,x">b</a>',
    )
    assert.doesNotMatch(out, /javascript:|data:/)
  })
  it('drops styles, forms and frames', () => {
    const out = html(
      '<div style="position:fixed">x</div><form action="https://x"><input name="p"></form><iframe src="https://x"></iframe>',
    )
    assert.doesNotMatch(out, /style=|<form|<iframe|name="p"/)
  })
  it('keeps what GitHub markdown uses', () => {
    const out = html(
      '<details><summary>More</summary>\n\nbody\n</details>\n\n- [x] done\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<sub>small</sub>',
    )
    assert.match(out, /<details><summary>More<\/summary>/)
    assert.match(out, /<input(?=[^>]*type="checkbox")(?=[^>]*checked)(?=[^>]*disabled)/)
    assert.match(out, /<table>/)
    assert.match(out, /<sub>small<\/sub>/)
  })
  it('opens outside links in a new tab without an opener', () => {
    assert.match(
      html('[x](https://example.com)'),
      /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">/,
    )
  })
})

describe('renderMarkdown keeps the page its own', () => {
  it('drops ids and classes the text chose', () => {
    const out = renderMarkdown('<div id="gh" class="inp-draft dec-opt">x</div>', ctx)
    assert.doesNotMatch(out, /id="gh"|inp-draft|dec-opt/)
  })
  it('prefixes heading ids, and points in-document links at them', () => {
    const out = renderMarkdown('# Live\n\n[back](#live)', ctx)
    assert.match(out, /<h1 id="h-live">/)
    assert.match(out, /href="#h-live"/)
  })
  it('keeps the classes its own renderers add', () => {
    assert.match(renderMarkdown('```go\nfunc a() {}\n```', ctx), /class="hljs-keyword"/)
    assert.match(
      renderMarkdown('> [!NOTE]\n> hi', ctx),
      /class="markdown-alert markdown-alert-note"/,
    )
  })
})

describe('renderMarkdown links', () => {
  it("escapes a PR's ADR file name in the link it makes", () => {
    const evil = 'docs/adr/26-12-03-123-"><img src=x onerror=alert(1)>.md'
    const out = renderMarkdown('see 26-12-03-123', { ...ctx, extraAdrs: [evil] })
    assert.doesNotMatch(out, /<img|onerror=alert/)
    assert.match(
      out,
      /<a class="ref" href="https:\/\/github.com\/o\/r\/blob\/abc123\/docs\/adr\/26-12-03-123-%22%3E%3Cimg[^"]*">26-12-03-123<\/a>/,
    )
  })
  it('links #N to the repository', () => {
    assert.match(
      renderMarkdown('see #12', ctx),
      /<a class="ref" href="https:\/\/github.com\/o\/r\/issues\/12">#12<\/a>/,
    )
  })
  it('leaves #N inside code alone', () => {
    assert.doesNotMatch(renderMarkdown('`#12`', ctx), /issues\/12/)
  })
  it('points relative links at the PR head', () => {
    assert.match(
      renderMarkdown('[d](../DESIGN.md)', { ...ctx, dir: 'docs/adr' }),
      /href="https:\/\/github.com\/o\/r\/blob\/abc123\/docs\/DESIGN.md"/,
    )
  })
})

describe('renderAdr', () => {
  const adr =
    '# Title\n\n## Context\n\nWe keep the data on disk.\n\n## Decision\n\nWe move it to memory.\n'
  it('marks each quote in the block that holds it', () => {
    const { blocks, toc } = renderAdr(
      adr,
      [{ quote: 'move it to memory', kind: 'decision', note: 'the change' }],
      ctx,
    )
    const hit = blocks.find((b) => b.notes.length)!
    assert.match(hit.html, /<mark class="k-decision" data-n="1">move it to memory<\/mark>/)
    assert.deepEqual(
      toc.map((t) => t.text),
      ['Context', 'Decision'],
    )
  })
  it("never lets the AI's kind out of a class name", () => {
    const { blocks } = renderAdr(
      adr,
      [{ quote: 'keep the data', kind: '"><script>x</script>', note: '' }],
      ctx,
    )
    const hit = blocks.find((b) => b.notes.length)!
    assert.match(hit.html, /class="k-note"/)
    assert.doesNotMatch(hit.html, /<script/)
  })
})
