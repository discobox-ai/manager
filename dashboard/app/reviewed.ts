// "Reviewed" marks, keyed by a fingerprint of the content they were made on:
// a hunk by its own lines, a file by its whole old and new text. When the
// content changes the fingerprint does too, and the mark no longer applies.
// Kept in <data>/reviewed.json.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATA_DIR } from './config.ts'

import type { Row } from './filediff.ts'

const FILE = join(DATA_DIR, 'reviewed.json')
const marks: Map<string, string> = load()

function load(): Map<string, string> {
  try {
    if (existsSync(FILE)) return new Map(Object.entries(JSON.parse(readFileSync(FILE, 'utf8'))))
  } catch {}
  return new Map()
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 20)
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

// A hunk: its path and its lines' kind and text, not their numbers, so edits
// elsewhere that only move it keep it reviewed.
export const hunkKey = (path: string, rows: Row[]) =>
  'h:' + hash(path + '\0' + rows.map((r) => r.t[0] + text(r.html)).join('\n'))
// A file: its path and its whole old and new contents.
export const fileKey = (path: string, base?: string | null, head?: string | null) =>
  'f:' + hash(path + '\0' + (base ?? '') + '\0' + (head ?? ''))

export const isReviewed = (key: string) => marks.has(key)

export function setReviewed(key: string, on: boolean) {
  if (!/^[hf]:[0-9a-f]{20}$/.test(key)) return false
  if (on) marks.set(key, new Date().toISOString())
  else marks.delete(key)
  const tmp = FILE + '.tmp'
  writeFileSync(tmp, JSON.stringify(Object.fromEntries(marks), null, 1))
  renameSync(tmp, FILE)
  return true
}
