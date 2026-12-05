// Decision cards: pick an option (the recommended one is first), add a note,
// send. Sending posts the decision on the issue as the signed-in person's
// comment, in a fixed shape the manager reads, then has the server fetch the
// issue so it shows as answered. Choices and notes are kept in this browser
// until sent, and survive live updates.
;(() => {
  const MARK = '<!-- prr-decision -->'
  const token = () => sessionStorage.getItem('gh-token') || localStorage.getItem('gh-token')
  const draftKey = (card) => 'decision:' + card.dataset.dec
  const esc = (s) =>
    String(s).replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
    )

  function readDraft(card) {
    try {
      return JSON.parse(localStorage.getItem(draftKey(card)) || 'null')
    } catch {
      return null
    }
  }
  function saveDraft(card) {
    const opt = card.querySelector('.dec-opt[aria-checked="true"]')?.dataset.opt ?? null
    const note = card.querySelector('textarea').value
    try {
      opt == null && !note
        ? localStorage.removeItem(draftKey(card))
        : localStorage.setItem(draftKey(card), JSON.stringify({ opt, note }))
    } catch {}
  }
  function restore() {
    document.querySelectorAll('section.dec[data-repo]').forEach((card) => {
      const d = readDraft(card)
      if (!d) return
      card
        .querySelectorAll('.dec-opt')
        .forEach((b) => b.setAttribute('aria-checked', String(b.dataset.opt === d.opt)))
      const ta = card.querySelector('textarea')
      if (ta && !ta.value) ta.value = d.note || ''
    })
    const only = document.getElementById('dec-unanswered')
    if (only) {
      try {
        only.checked = localStorage.getItem('decisions:unanswered') === '1'
      } catch {}
      document.documentElement.classList.toggle('dec-only-open', only.checked)
    }
  }
  const say = (card, text, cls = '') => {
    const m = card.querySelector('.gmsg')
    m.className = 'gmsg ' + cls
    m.textContent = text
  }

  document.addEventListener('click', async (e) => {
    const draft = e.target.closest('.inp-draft')
    if (draft) {
      const card = draft.closest('section.dec')
      const ta = card.querySelector('textarea')
      ta.value = draft.dataset.reply
      card.querySelectorAll('.inp-draft').forEach((b) => b.classList.toggle('on', b === draft))
      ta.focus()
      // select the first [placeholder] so it can be typed over
      const m = ta.value.match(/\[[^\]]+\]/)
      if (m) ta.setSelectionRange(m.index, m.index + m[0].length)
      return saveDraft(card)
    }
    const opt = e.target.closest('.dec-opt')
    if (opt) {
      const card = opt.closest('section.dec')
      const on = opt.getAttribute('aria-checked') !== 'true'
      card.querySelectorAll('.dec-opt').forEach((b) => b.setAttribute('aria-checked', 'false'))
      opt.setAttribute('aria-checked', String(on))
      return saveDraft(card)
    }
    const send = e.target.closest('[data-dec-send]')
    if (!send) return
    const card = send.closest('section.dec')
    if (card.dataset.kind === 'input') return sendInput(card, send)
    const chosen = card.querySelector('.dec-opt[aria-checked="true"]')
    const note = card.querySelector('textarea').value.trim()
    if (!chosen && !note)
      return say(card, 'Pick an option, or write your answer in the note.', 'bad')
    if (!token())
      return say(
        card,
        'Sign in with GitHub on any report page first (the sign-in is shared).',
        'bad',
      )
    const rec = card
      .querySelector(`.dec-opt[data-opt="${card.dataset.rec}"] b`)
      ?.childNodes[0]?.textContent.trim()
    const title = chosen?.querySelector('b').childNodes[0].textContent.trim()
    const detail = chosen?.querySelector('.dec-b > span')?.textContent.trim()
    const question = card.querySelector('h3').textContent.trim()
    const body = [
      `**Decision:** ${chosen ? title : 'see note'}`,
      chosen ? detail : '',
      note ? `\n**Note:** ${note}` : '',
      `\n<sub>Answering "${question}" from the dashboard${rec && chosen && title !== rec ? ` (the recommendation was: ${rec})` : chosen && title === rec ? ' (the recommended option)' : ''}.</sub>`,
      MARK,
    ]
      .filter(Boolean)
      .join('\n')
    send.disabled = true
    send.textContent = 'sending…'
    const r = await fetch(
      `https://api.github.com/repos/${card.dataset.repo}/issues/${card.dataset.number}/comments`,
      {
        method: 'POST',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer ' + token(),
          'content-type': 'application/json',
          'x-github-api-version': '2022-11-28',
        },
        body: JSON.stringify({ body }),
      },
    ).catch(() => null)
    if (!r || !r.ok) {
      const j = r ? await r.json().catch(() => ({})) : {}
      send.disabled = false
      send.textContent = 'send'
      return say(card, 'Not sent: ' + (j.message || (r ? r.status : 'network error')), 'bad')
    }
    try {
      localStorage.removeItem(draftKey(card))
    } catch {}
    card.classList.add('answered')
    updateBar()
    send.textContent = 'sent ✓'
    say(card, 'Posted on the issue for the manager.', 'ok')
    fetch('/issues/refresh', { method: 'POST' }).catch(() => {})
  })
  document.addEventListener('input', (e) => {
    const card = e.target.closest?.('section.dec')
    if (card && e.target.matches('textarea')) saveDraft(card)
  })
  document.addEventListener('change', (e) => {
    if (e.target.id !== 'dec-unanswered') return
    try {
      localStorage.setItem('decisions:unanswered', e.target.checked ? '1' : '0')
    } catch {}
    document.documentElement.classList.toggle('dec-only-open', e.target.checked)
  })
  // An input reply: post the box's text as the owner's comment.
  async function sendInput(card, send) {
    const reply = card.querySelector('textarea').value.trim()
    if (!reply) return say(card, 'Pick a draft or write a reply first.', 'bad')
    if (/\[[^\]]+\]/.test(reply)) return say(card, 'Fill in the [placeholder] first.', 'bad')
    if (!token())
      return say(
        card,
        'Sign in with GitHub on any report page first (the sign-in is shared).',
        'bad',
      )
    const question = card.querySelector('h3').textContent.trim()
    const body = `${reply}\n\n<sub>Answering "${question}" from the dashboard.</sub>\n${MARK}`
    send.disabled = true
    send.textContent = 'sending…'
    const r = await fetch(
      `https://api.github.com/repos/${card.dataset.repo}/issues/${card.dataset.number}/comments`,
      {
        method: 'POST',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer ' + token(),
          'content-type': 'application/json',
          'x-github-api-version': '2022-11-28',
        },
        body: JSON.stringify({ body }),
      },
    ).catch(() => null)
    if (!r || !r.ok) {
      const j = r ? await r.json().catch(() => ({})) : {}
      send.disabled = false
      send.textContent = 'send'
      return say(card, 'Not sent: ' + (j.message || (r ? r.status : 'network error')), 'bad')
    }
    try {
      localStorage.removeItem(draftKey(card))
    } catch {}
    card.classList.add('answered')
    updateBar()
    send.textContent = 'sent ✓'
    say(card, 'Posted on the issue for the manager.', 'ok')
    fetch('/issues/refresh', { method: 'POST' }).catch(() => {})
  }

  // Lazy cards: a missing or stale analysis is requested when it comes into
  // view (or within a screen of it), so only what's looked at costs AI.
  const asked = new Set()
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue
        const c = en.target
        io.unobserve(c)
        const key = c.dataset.dec + '|' + c.dataset.analysisMark
        if (asked.has(key)) continue
        asked.add(key)
        fetch(`/issue/${c.dataset.short}/${c.dataset.number}/analyse`, { method: 'POST' }).catch(
          () => {},
        )
      }
    },
    { rootMargin: '0px 0px 100% 0px' },
  )
  const watchPending = () =>
    document.querySelectorAll('section.dec[data-analysis-mark]').forEach((c) => io.observe(c))

  // Swap in one card when its issue changes (options written, answered…),
  // unless its note is being typed in: then once the note loses focus.
  const withTitle = () => (document.querySelector('.dec-bar') ? '1' : '0')
  async function refreshCard(card) {
    if (card.contains(document.activeElement) && document.activeElement.matches('textarea')) {
      document.activeElement.addEventListener('blur', () => refreshCard(card), { once: true })
      return
    }
    const r = await fetch(
      `/issue/${card.dataset.short}/${card.dataset.number}/card?title=${withTitle()}`,
      { cache: 'no-store' },
    ).catch(() => null)
    if (!r || !r.ok) return
    const tpl = document.createElement('template')
    tpl.innerHTML = (await r.text()).trim()
    const fresh = tpl.content.firstElementChild
    if (!fresh) return
    card.replaceWith(fresh)
    restore()
    if (fresh.hasAttribute('data-analysis-mark')) io.observe(fresh)
    updateBar()
  }
  function updateBar() {
    const cards = [...document.querySelectorAll('section.dec[data-repo]')]
    const done = cards.filter((c) => c.classList.contains('answered')).length
    const b = document.querySelector('.dec-bar b')
    if (b) b.textContent = `${done} / ${cards.length}`
    const p = document.querySelector('.dec-prog i')
    if (p) p.style.width = (cards.length ? Math.round((done / cards.length) * 100) : 0) + '%'
  }
  // Poll for changed issues (no held connection: see the report pages).
  let since = 0
  async function poll() {
    if (!document.getElementById('live')) {
      try {
        const d = await (
          await fetch('/changes?key=decisions&since=' + since, { cache: 'no-store' })
        ).json()
        if (since !== 0 && !d.reset)
          for (const key of d.keys)
            document
              .querySelectorAll('section.dec[data-dec]')
              .forEach((c) => c.dataset.dec === key && refreshCard(c))
        since = d.seq
      } catch {}
    }
    setTimeout(poll, document.hidden ? 15000 : 4000)
  }
  poll()

  document.addEventListener('DOMContentLoaded', () => {
    restore()
    watchPending()
  })
  document.addEventListener('regions-swapped', () => {
    restore()
    watchPending()
  })
})()
