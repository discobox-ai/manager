// Images in issue and PR text open in an overlay: fit to the window, zoom with
// the wheel (around the pointer), +/- or the buttons, drag to pan, double-click
// to toggle fit/100%, ←/→ for the other images in the same message, Esc closes.
;(() => {
  const PICK = '.md img:not(.av):not(.emoji)'
  let box,
    stage,
    img,
    pct,
    count,
    list = [],
    at = 0
  let s = 1,
    fit = 1,
    x = 0,
    y = 0

  function build() {
    box = document.createElement('div')
    box.className = 'lb'
    box.hidden = true
    box.innerHTML = `
      <div class="lb-bar">
        <span class="lb-count"></span>
        <span class="lb-sp"></span>
        <button type="button" data-a="out" title="Zoom out (−)">−</button>
        <span class="lb-pct"></span>
        <button type="button" data-a="in" title="Zoom in (+)">+</button>
        <button type="button" data-a="fit" title="Fit (0)">Fit</button>
        <button type="button" data-a="one" title="Actual size (1)">1:1</button>
        <a class="lb-open" target="_blank" rel="noopener" title="Open the original">Open ↗</a>
        <button type="button" data-a="close" title="Close (Esc)">✕</button>
      </div>
      <div class="lb-stage"><img alt=""></div>
      <button type="button" class="lb-nav lb-prev" data-a="prev" title="Previous (←)">‹</button>
      <button type="button" class="lb-nav lb-next" data-a="next" title="Next (→)">›</button>`
    document.body.append(box)
    stage = box.querySelector('.lb-stage')
    img = stage.querySelector('img')
    pct = box.querySelector('.lb-pct')
    count = box.querySelector('.lb-count')

    box.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a
      if (a === 'in') zoomBy(1.25)
      else if (a === 'out') zoomBy(0.8)
      else if (a === 'fit') reset()
      else if (a === 'one') setScale(1)
      else if (a === 'close') close()
      else if (a === 'prev') go(-1)
      else if (a === 'next') go(1)
      else if (e.target === stage && !moved) close() // a click on the backdrop
    })
    stage.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY)
      },
      { passive: false },
    )
    stage.addEventListener('dblclick', (e) => {
      if (Math.abs(s - fit) < 0.01) setScale(Math.max(1, fit * 2), e.clientX, e.clientY)
      else reset()
    })
    let drag = null,
      moved = false
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      drag = { px: e.clientX, py: e.clientY, x, y }
      moved = false
      stage.setPointerCapture(e.pointerId)
      stage.classList.add('drag')
    })
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return
      const dx = e.clientX - drag.px,
        dy = e.clientY - drag.py
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true
      x = drag.x + dx
      y = drag.y + dy
      paint()
    })
    const end = () => {
      drag = null
      stage.classList.remove('drag')
    }
    stage.addEventListener('pointerup', end)
    stage.addEventListener('pointercancel', end)
    img.addEventListener('load', reset)
    window.addEventListener('resize', () => {
      if (!box.hidden) reset()
    })
    document.addEventListener('keydown', (e) => {
      if (box.hidden) return
      if (e.key === 'Escape') close()
      else if (e.key === '+' || e.key === '=') zoomBy(1.25)
      else if (e.key === '-') zoomBy(0.8)
      else if (e.key === '0') reset()
      else if (e.key === '1') setScale(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
      else return
      e.preventDefault()
    })
  }

  function paint() {
    img.style.transform = `translate(${x}px, ${y}px) scale(${s})`
    pct.textContent = Math.round(s * 100) + '%'
  }
  // Fit the whole image in the stage (never enlarge past 100%), centred.
  function reset() {
    const w = img.naturalWidth || 1,
      h = img.naturalHeight || 1
    const r = stage.getBoundingClientRect()
    fit = Math.min(1, (r.width - 48) / w, (r.height - 48) / h)
    s = fit
    x = (r.width - w * s) / 2
    y = (r.height - h * s) / 2
    paint()
  }
  // Zoom keeping the point under (cx, cy), the stage centre by default, still.
  function setScale(n, cx, cy) {
    n = Math.min(Math.max(n, Math.min(fit, 0.1)), 16)
    const r = stage.getBoundingClientRect()
    const px = (cx ?? r.left + r.width / 2) - r.left,
      py = (cy ?? r.top + r.height / 2) - r.top
    x = px - (px - x) * (n / s)
    y = py - (py - y) * (n / s)
    s = n
    paint()
  }
  const zoomBy = (f, cx, cy) => setScale(s * f, cx, cy)

  function show(i) {
    at = (i + list.length) % list.length
    const src = list[at].currentSrc || list[at].src
    img.style.transform = ''
    img.src = src
    box.querySelector('.lb-open').href = src
    count.textContent = list.length > 1 ? `${at + 1} / ${list.length}` : list[at].alt || ''
    box.classList.toggle('multi', list.length > 1)
    if (img.complete && img.naturalWidth) reset()
  }
  const go = (d) => list.length > 1 && show(at + d)
  function open(el) {
    if (!box) build()
    const scope = el.closest('.md')
    list = [...scope.querySelectorAll(PICK)]
    box.hidden = false
    document.documentElement.classList.add('lb-on')
    show(Math.max(0, list.indexOf(el)))
  }
  function close() {
    box.hidden = true
    img.removeAttribute('src')
    document.documentElement.classList.remove('lb-on')
  }

  // Capture, so a GitHub-style <a href=image><img></a> wrapper doesn't navigate.
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest?.(PICK)
      if (!el || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      open(el)
    },
    true,
  )
})()
