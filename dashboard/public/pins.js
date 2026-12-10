// Pins (owner, 2026-12-10: "pin boxes in the dashboard ... keep that state
// browser local ... a pinned section at the top in the left nav"). Every PR
// and issue in the rail and on the index gets a pin; pinned ones are copied
// into a "Pinned" group at the top of both, in the order they were pinned.
// The pins live in this browser only (localStorage), with the title and link
// kept so a pin whose PR merged or whose issue left the lists still shows,
// dimmed, until it's unpinned.
;(() => {
  const KEY = 'pinned'
  const FOLDED = 'folded-groups'

  const read = () => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || '[]')
      return Array.isArray(v) ? v.filter((p) => p && typeof p.key === 'string') : []
    } catch {
      return []
    }
  }
  const write = (pins) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(pins))
    } catch {}
  }
  const folded = () => {
    try {
      return new Set(JSON.parse(localStorage.getItem(FOLDED) || '[]'))
    } catch {
      return new Set()
    }
  }

  const css = document.createElement('style')
  css.textContent = `
    .pin { cursor: pointer; opacity: 0; color: var(--muted); font-size: 12px; line-height: 1;
      padding: 0 2px; background: none; border: 0; transition: opacity .1s; }
    .rail .rp { position: relative; }
    .rail .rp > .pin { position: absolute; top: 6px; right: 6px; }
    .rail .rp:has(> .pin) .rt { padding-right: 16px; }
    .rail .rp:hover > .pin, tr[data-key]:hover .pin, .pin.on, .pin:focus-visible { opacity: 1; }
    .pin.on { color: var(--accent); }
    .pin:hover { color: var(--accent); }
    td.pin-c { width: 18px; padding-right: 0; }
    .pinned-group .gone { opacity: .55; }
    .pinned-group .gone .rt { text-decoration: line-through; }
    .pinned-empty { font: 11px var(--mono); color: var(--muted); margin: 0 8px 6px; }
  `
  document.head.appendChild(css)

  const keyed = (root) =>
    [...root.querySelectorAll('[data-key]')].filter(
      (el) =>
        !el.closest('.pinned-group') && (el.matches('.rail a.rp') || el.matches('tr[data-key]')),
    )

  const button = (key, on) => {
    const b = document.createElement('span')
    b.className = on ? 'pin on' : 'pin'
    b.setAttribute('role', 'button')
    b.tabIndex = 0
    b.dataset.pin = key
    b.title = on ? 'Unpin' : 'Pin to the top'
    b.setAttribute('aria-pressed', String(on))
    b.textContent = on ? '★' : '☆'
    return b
  }

  // Each original row gets its pin button (once), showing its state.
  function decorate(pins) {
    const on = new Set(pins.map((p) => p.key))
    for (const el of keyed(document)) {
      const key = el.dataset.key
      let b = el.querySelector(':scope > .pin, :scope > td.pin-c > .pin')
      if (!b) {
        b = button(key, false)
        if (el.tagName === 'TR') {
          const td = document.createElement('td')
          td.className = 'pin-c'
          td.appendChild(b)
          el.insertBefore(td, el.firstChild)
        } else el.appendChild(b)
      }
      const p = on.has(key)
      b.className = p ? 'pin on' : 'pin'
      b.textContent = p ? '★' : '☆'
      b.title = p ? 'Unpin' : 'Pin to the top'
      b.setAttribute('aria-pressed', String(p))
    }
    // Index tables whose rows got a pin cell keep their header row aligned.
    document.querySelectorAll('table.idx-t thead tr').forEach((tr) => {
      if (!tr.querySelector('th.pin-c')) {
        const th = document.createElement('th')
        th.className = 'pin-c'
        tr.insertBefore(th, tr.firstChild)
      }
    })
  }

  function stubLink(p) {
    const a = document.createElement('a')
    a.className = 'rp gone'
    a.href = p.href || '#'
    a.dataset.key = p.key
    a.innerHTML =
      '<span class="rt"></span><span class="rm"><span></span><span class="state">not open</span></span>'
    a.querySelector('.rt').textContent = p.title || p.key
    a.querySelector('.rm span').textContent = p.key.replace(/^[^/]+\//, '').replace('#i', '#')
    return a
  }

  function stubRow(p, cols) {
    const tr = document.createElement('tr')
    tr.className = 'gone'
    tr.dataset.key = p.key
    const td = document.createElement('td')
    td.colSpan = Math.max(1, cols - 1)
    const a = document.createElement('a')
    a.href = p.href || '#'
    a.textContent = `${p.key.replace(/^[^/]+\//, '').replace('#i', '#')} ${p.title || ''} (not open)`
    td.appendChild(a)
    tr.appendChild(td)
    return tr
  }

  // The "Pinned · snoozed" group starts folded; which ones the viewer opened
  // is kept here (not in folded-groups, which assumes a group starts open).
  const OPENED = 'pinned-snoozed-open'
  const opened = () => {
    try {
      return new Set(JSON.parse(localStorage.getItem(OPENED) || '[]'))
    } catch {
      return new Set()
    }
  }

  function group(cls, where, summaryClass, title, count, chevFirst, snoozed) {
    const d = document.createElement('details')
    d.className = `${cls} pinned-group`
    if (snoozed) {
      d.dataset.pinsK = `${where}:snoozed`
      d.open = opened().has(d.dataset.pinsK)
    } else {
      // grp: so the page's own script remembers it folded, like every group.
      d.dataset.k = `grp:${where}:pinned`
      d.open = !folded().has(d.dataset.k)
    }
    const s = document.createElement('summary')
    s.className = summaryClass
    if (chevFirst) s.innerHTML = '<span class="chev"></span><span></span> <span></span>'
    else s.innerHTML = '<span><span class="chev"></span><span></span></span><span></span>'
    s.querySelector('.chev').nextElementSibling.textContent = title
    s.lastElementChild.textContent = String(count)
    d.appendChild(s)
    return d
  }

  // A pin is snoozed when its row on the page sits in the Snoozed group.
  const isSnoozed = (o) => !!o?.closest('details.g-snoozed, details[data-k="grp:index:snoozed"]')

  // The Pinned group at the top of the rail and of the index, and under it
  // "Pinned · snoozed" (folded at first) when a pin is snoozed; rebuilt.
  function build(pins) {
    document.querySelectorAll('.pinned-group').forEach((g) => g.remove())
    const originals = new Map(keyed(document).map((el) => [el.dataset.key, el]))
    const awake = pins.filter((p) => !isSnoozed(originals.get(p.key)))
    const asleep = pins.filter((p) => isSnoozed(originals.get(p.key)))

    const rail = document.querySelector('aside.rail')
    if (rail) {
      const railItem = (p) => {
        const o = originals.get(p.key)
        const c = o && o.matches('.rail a.rp') ? o.cloneNode(true) : stubLink(p)
        if (!c.querySelector(':scope > .pin')) c.appendChild(button(p.key, true))
        return c
      }
      const groups = []
      if (awake.length || !asleep.length) {
        const g = group('rgrp g-pinned', 'rail', 'rail-h', 'Pinned', awake.length, false, false)
        if (!pins.length) {
          const e = document.createElement('div')
          e.className = 'pinned-empty'
          e.textContent = 'Pin a PR or issue with ☆'
          g.appendChild(e)
        }
        awake.forEach((p) => g.appendChild(railItem(p)))
        groups.push(g)
      }
      if (asleep.length) {
        const g = group(
          'rgrp g-pinned',
          'rail',
          'rail-h',
          'Pinned · snoozed',
          asleep.length,
          false,
          true,
        )
        asleep.forEach((p) => g.appendChild(railItem(p)))
        groups.push(g)
      }
      const top = rail.querySelector(':scope > .rail-top')
      top ? top.after(...groups) : rail.prepend(...groups)
    }

    const first = document.querySelector('details.igrp')
    if (first && pins.length) {
      const cols = Math.max(
        2,
        ...[...document.querySelectorAll('table.idx-t tbody tr')].map((r) => r.children.length),
      )
      const indexGroup = (list, title, snoozed) => {
        const g = group('igrp', 'index', 'idx-g', title, list.length, true, snoozed)
        const table = document.createElement('table')
        table.className = 'idx-t'
        const body = document.createElement('tbody')
        for (const p of list) {
          const o = originals.get(p.key)
          body.appendChild(o && o.tagName === 'TR' ? o.cloneNode(true) : stubRow(p, cols))
        }
        table.appendChild(body)
        g.appendChild(table)
        return g
      }
      const groups = []
      if (awake.length) groups.push(indexGroup(awake, 'Pinned', false))
      if (asleep.length) groups.push(indexGroup(asleep, 'Pinned · snoozed', true))
      first.before(...groups)
    }
  }

  function describe(key) {
    const el = keyed(document).find((x) => x.dataset.key === key)
    if (!el) return { key }
    const link = el.tagName === 'A' ? el : el.querySelector('a[href]')
    const title =
      el.querySelector('.rt')?.textContent ||
      [...el.querySelectorAll('td')]
        .map((td) => td.textContent.trim())
        .find((t) => t.length > 12) ||
      ''
    return { key, title: title.trim().slice(0, 200), href: link?.getAttribute('href') || '' }
  }

  function apply() {
    const pins = read()
    decorate(pins)
    build(pins)
  }

  function toggle(key) {
    const pins = read()
    const i = pins.findIndex((p) => p.key === key)
    if (i >= 0) pins.splice(i, 1)
    else pins.push(describe(key))
    write(pins)
    apply()
  }

  const hit = (e) => e.target.closest?.('[data-pin]')
  document.addEventListener(
    'click',
    (e) => {
      const b = hit(e)
      if (!b) return
      e.preventDefault()
      e.stopPropagation()
      toggle(b.dataset.pin)
    },
    true,
  )
  document.addEventListener('keydown', (e) => {
    const b = hit(e)
    if (!b || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    toggle(b.dataset.pin)
  })
  document.addEventListener(
    'toggle',
    (e) => {
      const d = e.target
      if (!(d instanceof HTMLDetailsElement) || !d.dataset.pinsK) return
      const o = opened()
      d.open ? o.add(d.dataset.pinsK) : o.delete(d.dataset.pinsK)
      try {
        localStorage.setItem(OPENED, JSON.stringify([...o]))
      } catch {}
    },
    true,
  )
  // Another tab pinned or unpinned something.
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) apply()
  })
  document.addEventListener('DOMContentLoaded', apply)
  // Live updates replace the lists: pin them again.
  document.addEventListener('regions-swapped', apply)
})()
