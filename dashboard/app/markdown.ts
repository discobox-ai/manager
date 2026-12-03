// GitHub-flavoured Markdown for ADRs and issue/PR text: alerts, footnotes,
// heading anchors, highlighted code, Mermaid, and links that work here.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import hljs from 'highlight.js'
import { Marked } from 'marked'
import markedAlert from 'marked-alert'
import markedFootnote from 'marked-footnote'
import { gfmHeadingId } from 'marked-gfm-heading-id'

import { checkoutDir } from '../pipeline/repo-cache.ts'
import { sanitize } from './sanitize.ts'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const md = new Marked({ gfm: true, breaks: false })
md.use(markedAlert(), markedFootnote(), gfmHeadingId({ prefix: 'h-' }), {
  renderer: {
    code({ text, lang }) {
      const l = (lang ?? '').split(/\s/)[0]
      if (l === 'mermaid') return `<pre class="mermaid">${esc(text)}</pre>\n`
      const body =
        l && hljs.getLanguage(l)
          ? hljs.highlight(text, { language: l, ignoreIllegals: true }).value
          : esc(text)
      return `<pre class="hl"><code class="hljs">${body}</code></pre>\n`
    },
  },
})

// ADR ids → file names, from the repository's checkout (its default branch,
// as the decision cards read it), listed again at most every 30 minutes. A
// repository with no checkout yet links no ADR ids.
const adrIndex = new Map<string, { at: number; files: Map<string, string> }>()
function adrs(repo: string): Map<string, string> {
  const hit = adrIndex.get(repo)
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.files
  const files = new Map<string, string>()
  try {
    for (const f of readdirSync(join(checkoutDir(repo), 'docs', 'adr'))) {
      const m = f.match(/^(\d{2}-\d{2}-\d{2}-\d{3}|\d{4})-.*\.md$/)
      if (m) files.set(m[1]!, f)
    }
  } catch {}
  adrIndex.set(repo, { at: Date.now(), files })
  return files
}

export interface LinkCtx {
  repo: string // owner/name
  sha: string // the PR head, for relative links and new ADRs
  dir?: string // directory of the document, for relative links
  extraAdrs?: string[] // ADR files the PR adds (paths)
}

// Make links work on this page: relative links go to GitHub at the PR head;
// #123 and ADR ids in plain text become links (never inside code or links).
// Every rendered HTML string passes through here, so this is where it is
// sanitised (app/sanitize.ts). What it adds after that never passes the
// sanitiser, so every value it puts in is escaped here (dashboard/REVIEW.md).
const attr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export function linkify(html: string, ctx: LinkCtx): string {
  html = sanitize(html)
  const index = adrs(ctx.repo)
  const added = new Map<string, string>()
  for (const p of ctx.extraAdrs ?? []) {
    const f = p.split('/').pop()!
    const m = f.match(/^(\d{2}-\d{2}-\d{2}-\d{3}|\d{4})-/)
    if (m) added.set(m[1], p)
  }
  // File names come from the PR (and the default branch): each path segment
  // is URL-encoded, and the whole is escaped for the attribute it goes in.
  const path = (p: string) => p.split('/').map(encodeURIComponent).join('/')
  const adrUrl = (id: string) =>
    added.has(id)
      ? attr(`https://github.com/${ctx.repo}/blob/${ctx.sha}/${path(added.get(id)!)}`)
      : index.has(id)
        ? attr(`https://github.com/${ctx.repo}/blob/main/docs/adr/${path(index.get(id)!)}`)
        : null

  html = html.replace(/href="([^"#:][^":]*?)"/g, (m, href) => {
    if (/^(https?:|mailto:|\/)/.test(href)) return m
    const parts = [...(ctx.dir ? ctx.dir.split('/') : []), ...href.split('/')]
    const out: string[] = []
    for (const p of parts) p === '..' ? out.pop() : p && p !== '.' && out.push(p)
    return `href="https://github.com/${ctx.repo}/blob/${ctx.sha}/${out.join('/')}"`
  })

  let skip = 0 // inside <a>, <code>, <pre> or the title
  return html
    .split(/(<[^>]+>)/)
    .map((part) => {
      if (part.startsWith('<')) {
        const m = part.match(/^<(\/?)(a|code|pre|h1)\b/i)
        if (m) skip += m[1] ? -1 : 1
        return part
      }
      if (skip > 0 || !part) return part
      return part
        .replace(
          /(^|[^\w&/])#(\d{1,6})\b/g,
          (_m, pre, n) =>
            `${pre}<a class="ref" href="https://github.com/${ctx.repo}/issues/${n}">#${n}</a>`,
        )
        .replace(/\b(\d{2}-\d{2}-\d{2}-\d{3})\b/g, (m, id) => {
          const u = adrUrl(id)
          return u ? `<a class="ref" href="${u}">${m}</a>` : m
        })
        .replace(/\b(ADR |ADRs )?(0\d{3})\b(?!-)/g, (m, pre, id) => {
          const u = adrUrl(id)
          return u ? `${pre ?? ''}<a class="ref" href="${u}">${id}</a>` : m
        })
    })
    .join('')
}

export function renderMarkdown(src: string, ctx: LinkCtx): string {
  return linkify(md.parse(src, { async: false }) as string, ctx)
}
