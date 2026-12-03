import { createHash } from 'node:crypto'
// Whole-file diff rows with syntax highlighting; long unchanged runs folded.
import { diffLines } from 'diff'
import hljs from 'highlight.js'

export interface Row {
  t: 'ctx' | 'add' | 'del'
  o?: number
  n?: number
  html: string
}
export type Chunk = { fold: false; rows: Row[] } | { fold: true; rows: Row[] }

const LANG: Record<string, string> = {
  go: 'go',
  md: 'markdown',
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  sh: 'bash',
  bash: 'bash',
  nix: 'nix',
  toml: 'ini',
  mod: 'go',
  sql: 'sql',
  css: 'css',
  html: 'xml',
}

function langOf(path: string): string | undefined {
  const base = path.split('/').pop()!
  if (/^Dockerfile/.test(base)) return 'dockerfile'
  if (/^Taskfile/.test(base)) return 'yaml'
  return LANG[base.split('.').pop() ?? '']
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Highlight a whole file, then split into lines, re-opening spans that
// cross a line break so each line is self-contained HTML.
function highlight(src: string, lang?: string): string[] {
  const html =
    lang && hljs.getLanguage(lang)
      ? hljs.highlight(src, { language: lang, ignoreIllegals: true }).value
      : esc(src)
  const out: string[] = []
  let stack: string[] = []
  for (const line of html.split('\n')) {
    let s = stack.join('')
    const re = /<span[^>]*>|<\/span>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line))) m[0] === '</span>' ? stack.pop() : stack.push(m[0])
    s += line + '</span>'.repeat(stack.length)
    out.push(s)
  }
  return out
}

// Highlighted diffs, cached by the file's content (path and both versions).
const cache: Map<string, Chunk[]> = new Map()
export function fileDiff(path: string, base: string | null, head: string | null): Chunk[] {
  const key = createHash('sha256')
    .update(path + '\0' + (base ?? '') + '\0' + (head ?? ''))
    .digest('hex')
  let hit = cache.get(key)
  if (!hit) {
    hit = foldRows(diffRows(path, base, head))
    cache.set(key, hit)
    if (cache.size > 400) cache.delete(cache.keys().next().value!)
  }
  return hit
}

// The same diff without highlighting: enough to count hunks and key them
// (hunk keys hash the text, not the markup), at a fraction of the cost.
const plainCache: Map<string, Chunk[]> = new Map()
export function plainDiff(path: string, base: string | null, head: string | null): Chunk[] {
  const key = createHash('sha256')
    .update(path + '\0' + (base ?? '') + '\0' + (head ?? ''))
    .digest('hex')
  let hit = plainCache.get(key)
  if (!hit) {
    hit = foldRows(diffRows(path, base, head, false))
    plainCache.set(key, hit)
    if (plainCache.size > 2000) plainCache.delete(plainCache.keys().next().value!)
  }
  return hit
}

export function diffRows(path: string, base: string | null, head: string | null, hl = true): Row[] {
  const lang = langOf(path)
  const a = base ?? '',
    b = head ?? ''
  const ha = hl ? highlight(a, lang) : a.split('\n').map(esc),
    hb = hl ? highlight(b, lang) : b.split('\n').map(esc)
  const rows: Row[] = []
  let o = 0,
    n = 0
  for (const part of diffLines(a, b)) {
    const count = part.count ?? part.value.split('\n').length - (part.value.endsWith('\n') ? 1 : 0)
    for (let i = 0; i < count; i++) {
      if (part.added) rows.push({ t: 'add', n: n + 1, html: hb[n++] ?? '' })
      else if (part.removed) rows.push({ t: 'del', o: o + 1, html: ha[o++] ?? '' })
      else (rows.push({ t: 'ctx', o: o + 1, n: n + 1, html: hb[n] ?? '' }), o++, n++)
    }
  }
  return rows
}

// Fold unchanged runs, keeping 3 lines of context around each change.
export function foldRows(rows: Row[]): Chunk[] {
  const CTX = 3
  const chunks: Chunk[] = []
  let i = 0
  while (i < rows.length) {
    if (rows[i].t !== 'ctx') {
      const start = i
      while (i < rows.length && rows[i].t !== 'ctx') i++
      push(rows.slice(start, i))
      continue
    }
    const start = i
    while (i < rows.length && rows[i].t === 'ctx') i++
    const run = rows.slice(start, i)
    const lead = start === 0 ? 0 : CTX
    const tail = i === rows.length ? 0 : CTX
    if (run.length > lead + tail + 4) {
      push(run.slice(0, lead))
      chunks.push({ fold: true, rows: run.slice(lead, run.length - tail) })
      push(run.slice(run.length - tail))
    } else push(run)
  }
  function push(r: Row[]) {
    if (!r.length) return
    const last = chunks[chunks.length - 1]
    if (last && !last.fold) last.rows.push(...r)
    else chunks.push({ fold: false, rows: r })
  }
  return chunks
}
