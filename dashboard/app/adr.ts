// Split an ADR into markdown blocks, attach each AI annotation to the block
// that holds its quote, and <mark> the quote inside the block's HTML.
import type { Token, Tokens } from 'marked'

import { linkify, md, type LinkCtx } from './markdown.ts'

export interface Annotation {
  quote: string
  kind: string
  note: string
}
export interface AdrBlock {
  html: string
  notes: (Annotation & { index: number })[]
  meta?: { key: string; html: string }[] // the ADR's opening Status/Date/... list
}
export interface TocEntry {
  id: string
  text: string
  depth: number
}

const norm = (s: string) => s.replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim()
const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

// Regex over rendered HTML for a quote: whitespace may be any run, and any
// tag (from `code`, *em*, links) may sit between characters' words.
function quoteRegex(quote: string): RegExp {
  const words = norm(quote)
    .split(' ')
    .map((w) =>
      [...w]
        .map((ch) =>
          ch === "'"
            ? "(?:'|&#39;|’)"
            : ch === '"'
              ? '(?:"|&quot;)'
              : esc(ch).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        )
        .join('(?:<[^>]+>)*'),
    )
  return new RegExp(words.join('(?:\\s|<[^>]+>)+'))
}

// "- **Status**: Proposed" style lists right under the title.
function metaOf(t: Token): { key: string; md: string }[] | null {
  if (t.type !== 'list') return null
  const items = (t as Tokens.List).items.map((i) => i.text.match(/^\*\*([^*]+)\*\*:?\s*([\s\S]*)$/))
  if (!items.length || items.some((m) => !m) || !/^status:?$/i.test(items[0]![1].trim()))
    return null
  return items.map((m) => ({
    key: m![1].replace(/:$/, '').trim(),
    md: m![2].replace(/^:\s*/, '').trim(),
  }))
}

export function renderAdr(
  markdown: string,
  annotations: Annotation[],
  ctx: LinkCtx,
): { blocks: AdrBlock[]; toc: TocEntry[] } {
  const tokens = md.lexer(markdown).filter((t) => t.type !== 'space')
  const blocks: AdrBlock[] = []
  const toc: TocEntry[] = []
  const used = new Set<number>()
  for (const t of tokens) {
    let html = linkify(md.parser([t] as any), ctx)
    const meta = metaOf(t)
    if (t.type === 'heading') {
      const h = t as Tokens.Heading
      const id = html.match(/id="([^"]+)"/)?.[1]
      if (id && h.depth >= 2 && h.depth <= 3)
        toc.push({ id, text: h.text.replace(/[`*_]/g, ''), depth: h.depth })
    }
    const text = norm(t.raw)
    const notes: AdrBlock['notes'] = []
    annotations.forEach((a, index) => {
      // The kind becomes a class name: the AI's word for it, or plain.
      const kind = /^[a-z][a-z-]{0,20}$/.test(a.kind) ? a.kind : 'note'
      if (used.has(index) || !text.includes(norm(a.quote))) return
      used.add(index)
      notes.push({ ...a, index })
      html = html.replace(quoteRegex(a.quote), (m) => {
        // Wrap each text run separately so the marks never straddle tags.
        const wrapped = m.replace(
          /(^|>)([^<]+)(?=<|$)/g,
          (_s, gt, txt) => `${gt}<mark class="k-${kind}" data-n="${index + 1}">${txt}</mark>`,
        )
        return wrapped.replace(/(<mark[^>]*>)/, `<sup class="pin k-${kind}">${index + 1}</sup>$1`)
      })
    })
    blocks.push({
      html,
      notes,
      meta: meta?.map((m) => ({
        key: m.key,
        html: linkify(md.parseInline(m.md, { async: false }) as string, ctx),
      })),
    })
  }
  return { blocks, toc }
}
