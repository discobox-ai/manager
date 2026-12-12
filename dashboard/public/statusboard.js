// The pipeline page's hover layer (app/actions/statusboard-page.tsx): any element with data-tip shows its text
// (as text, never markup) beside the pointer, or beside the element when it
// has keyboard focus.
;(() => {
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
})()
