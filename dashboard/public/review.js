// Reviewed toggles on hunks and files. The mark is saved on the server against
// the content's fingerprint (data-rv), so it survives reloads and live updates
// and lapses by itself when the content changes.
;(() => {
  // A file's diff is fetched when the file is open (on toggle, on load, and
  // after a live update), so a collapsed file costs nothing.
  const loadOpen = () =>
    document
      .querySelectorAll('details.file[open] > .dr-in > .lazy:not([data-loading])')
      .forEach(async (el) => {
        el.dataset.loading = '1'
        try {
          const r = await fetch(el.dataset.src, { cache: 'no-store' })
          el.outerHTML = await r.text()
        } catch {
          el.textContent = "couldn't load this diff"
        }
      })
  document.addEventListener(
    'toggle',
    (e) => {
      if (e.target.matches?.('details.file') && e.target.open) loadOpen()
    },
    true,
  )
  document.addEventListener('DOMContentLoaded', loadOpen)
  document.addEventListener('regions-swapped', loadOpen)
  const label = (b, on) => (b.textContent = on ? '✓ reviewed' : 'reviewed')
  const recount = (file) => {
    const b = file?.querySelector(':scope > summary .rv-f')
    if (!b || b.classList.contains('on')) return
    const total = Number(b.dataset.hunks || 0)
    b.textContent = total > 1 ? `${file.querySelectorAll('.hunk.hrv').length}/${total}` : 'reviewed'
  }
  // Snooze: set the PR aside until it changes, then open the next one in the
  // Open PRs list (taken from the rail before the lists change).
  const nextOpen = () => {
    const cur = document.querySelector('.rail a.rp.on')
    const list = [
      ...document.querySelectorAll(
        '.rail .rgrp.g-ready a.rp, .rail .rgrp.g-ci a.rp, .rail .rgrp.g-issues a.rp, .rail .rgrp.g-open a.rp',
      ),
    ]
    const i = list.indexOf(cur)
    return i >= 0 && list[i + 1] ? list[i + 1].getAttribute('href') : null
  }
  document.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-snz]')
    if (s) {
      const on = s.dataset.snz === 'on'
      const next = on ? nextOpen() : null
      s.disabled = true
      await fetch(s.closest('[data-snooze]').dataset.snooze, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ on }),
      }).catch(() => {})
      if (next) location.assign(next)
    }
  })
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rv]')
    if (!b) return
    // inside a file's <summary>: don't also open or close the file
    e.preventDefault()
    e.stopPropagation()
    const on = b.getAttribute('aria-pressed') !== 'true'
    b.setAttribute('aria-pressed', String(on))
    fetch('/reviewed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: b.dataset.rv, on }),
    }).catch(() => {})
    if (b.classList.contains('rv-h')) {
      b.closest('.hunk').classList.toggle('hrv', on)
      label(b, on)
      recount(b.closest('details.file'))
      return
    }
    const file = b.closest('details.file')
    b.classList.toggle('on', on)
    file?.classList.toggle('frv', on)
    if (on) {
      label(b, true)
      if (file) file.open = false // reviewed: fold it away, as GitHub's "Viewed" does
    } else recount(file)
  })
})()

// The copy button beside the box id in a report's header: puts the id on the
// clipboard.
;(() => {
  document.addEventListener('click', async (e) => {
    const b = e.target.closest?.('[data-copy]')
    if (!b) return
    e.preventDefault()
    try {
      await navigator.clipboard.writeText(b.dataset.copy)
      b.textContent = 'copied'
    } catch {
      b.textContent = 'select it'
    }
    setTimeout(() => (b.textContent = 'copy'), 1500)
  })
})()
