// The pipeline page's script (app/actions/statusboard-page.tsx): the hover
// tooltips, and the click-to-filter. Any element with data-filter filters
// the item tables to its items (by click, Enter or Space), the URL hash
// keeps the filter, and the bar above the tables says what it is and clears
// it. The filter's rules are statusboard-filter.js.
import { describe, formatFilter, isEmpty, matches, parseFilter } from './statusboard-filter.js'

// --- tooltips: an element's data-tip, as text, beside the pointer or focus ---
const tip = document.createElement('div')
tip.className = 'sb-tip'
tip.hidden = true
tip.setAttribute('role', 'tooltip')
document.body.appendChild(tip)
const show = (el, x, y) => {
  tip.textContent = el.dataset.tip
  tip.hidden = false
  const r = tip.getBoundingClientRect()
  const left = x + 14 + r.width > innerWidth ? x - 14 - r.width : x + 14
  const top = Math.min(Math.max(8, y - r.height / 2), innerHeight - r.height - 8)
  tip.style.left = `${Math.max(8, left)}px`
  tip.style.top = `${top}px`
}
document.addEventListener('pointermove', (e) => {
  const el = e.target instanceof Element ? e.target.closest('[data-tip]') : null
  if (el) show(el, e.clientX, e.clientY)
  else tip.hidden = true
})
document.addEventListener('pointerleave', () => (tip.hidden = true))
document.addEventListener('focusin', (e) => {
  const el = e.target instanceof Element ? e.target.closest('[data-tip]') : null
  if (!el) return
  const r = el.getBoundingClientRect()
  show(el, r.left + r.width / 2, r.top + r.height / 2)
})
document.addEventListener('focusout', () => (tip.hidden = true))
addEventListener('scroll', () => (tip.hidden = true), { passive: true })

// --- the filter ---
const names = JSON.parse(document.getElementById('sb-names')?.textContent || '{}')
const bar = document.getElementById('sb-filter')

function apply() {
  const f = parseFilter(location.hash)
  const on = !isEmpty(f)
  let shown = 0
  for (const row of document.querySelectorAll('tr[data-item]')) {
    const hit = !on || matches(row.dataset, f)
    row.hidden = !hit
    if (hit && row.closest('.sb-bucket')) shown++
  }
  for (const d of document.querySelectorAll('details.sb-bucket')) {
    const rows = d.querySelectorAll('tr[data-item]')
    const visible = [...rows].filter((r) => !r.hidden).length
    d.hidden = on && visible === 0
    if (on && visible > 0) d.open = true
    const c = d.querySelector('.sb-count')
    if (c) {
      c.dataset.all ??= c.textContent
      c.textContent = on ? `${visible} shown` : c.dataset.all
    }
  }
  for (const el of document.querySelectorAll('[data-filter]'))
    el.setAttribute(
      'aria-pressed',
      String(on && formatFilter(parseFilter(el.dataset.filter)) === formatFilter(f)),
    )
  if (bar) {
    bar.hidden = !on
    const what = bar.querySelector('.sb-filter-what')
    if (what)
      what.textContent = on ? `${describe(f, names)}: ${shown} item${shown === 1 ? '' : 's'}` : ''
  }
}

function choose(el) {
  const f = parseFilter(el.dataset.filter)
  const next = formatFilter(f)
  // A second click on the same section clears it.
  const target = next === formatFilter(parseFilter(location.hash)) ? '' : next
  history.replaceState(null, '', target || location.pathname + location.search)
  apply()
  if (target)
    document.getElementById('sb-items')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

document.addEventListener('click', (e) => {
  const el = e.target instanceof Element ? e.target.closest('[data-filter]') : null
  if (el) {
    e.preventDefault()
    choose(el)
  }
  if (e.target instanceof Element && e.target.closest('.sb-filter-clear')) {
    e.preventDefault()
    history.replaceState(null, '', location.pathname + location.search)
    apply()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return
  const el = e.target instanceof Element ? e.target.closest('[data-filter]') : null
  if (!el || el.tagName === 'BUTTON') return
  e.preventDefault()
  choose(el)
})
addEventListener('hashchange', apply)
apply()
