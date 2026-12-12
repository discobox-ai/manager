// The pipeline page's filter (owner, 2026-12-12: "click on sections of the
// graph and it will filter to those issues"), shared by the page
// (public/statusboard.js) and its tests. A filter is a few keys an item's
// row carries as data attributes. The URL hash holds it, so a filtered view
// can be linked: #repo=discobox-ai/discobox&group=blocked&kind=issue.

/** The keys a filter may use, in the order a description reads them. */
export const KEYS = ['tile', 'kind', 'repo', 'group', 'status', 'stage', 'age']

/** A filter from a URL hash (leading # optional); unknown keys are dropped. */
export function parseFilter(hash) {
  const out = {}
  const q = new URLSearchParams(String(hash || '').replace(/^#/, ''))
  for (const k of KEYS) {
    const v = q.get(k)
    if (v) out[k] = v
  }
  return out
}

/** The URL hash for a filter, '' for none. */
export function formatFilter(f) {
  const q = new URLSearchParams()
  for (const k of KEYS) if (f && f[k]) q.set(k, f[k])
  const s = q.toString()
  return s ? `#${s}` : ''
}

export const isEmpty = (f) => !f || KEYS.every((k) => !f[k])

/**
 * Whether an item matches: every key the filter names. `tiles` is the
 * space-separated list of tiles an item counts toward.
 */
export function matches(item, f) {
  for (const k of KEYS) {
    const want = f[k]
    if (!want) continue
    if (k === 'tile') {
      if (
        !String(item.tiles || '')
          .split(' ')
          .includes(want)
      )
        return false
    } else if (String(item[k] ?? '') !== want) return false
  }
  return true
}

/** A line saying what the filter shows, with the page's own names. */
export function describe(f, names = {}) {
  const name = (k, v) => (names[k] && names[k][v]) || v
  const parts = []
  if (f.tile) parts.push(name('tile', f.tile))
  if (f.kind) parts.push(f.kind === 'pr' ? 'PRs' : 'issues')
  if (f.repo) parts.push(`in ${f.repo.split('/').pop()}`)
  if (f.group) parts.push(name('group', f.group))
  if (f.status) parts.push(name('status', f.status))
  if (f.stage) parts.push(name('stage', f.stage))
  if (f.age) parts.push(`in that status ${name('age', f.age)}`)
  return parts.join(' · ')
}
