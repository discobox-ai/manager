// "mine only": hide every PR and issue in the lists that isn't assigned to the
// viewer (or, for a PR, whose issue isn't). The viewer is the GitHub login they
// signed in with, or one they type once. On/off and the login live in this
// browser; the assignments come from /mine (a GraphQL search, cached briefly).
;(() => {
  const ON = 'mine-only'
  const LOGIN = 'gh-login'
  const get = (k) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  }
  const set = (k, v) => {
    try {
      v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v)
    } catch {}
  }
  let keys = null
  let loadedFor = null
  let loadedAt = 0

  async function load() {
    const login = get(LOGIN)
    if (!login) return false
    if (keys && loadedFor === login && Date.now() - loadedAt < 5 * 60_000) return true
    const r = await fetch('/mine?login=' + encodeURIComponent(login), { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || r.status)
    keys = new Set(j.keys)
    loadedFor = login
    loadedAt = Date.now()
    return true
  }

  function apply() {
    const on = get(ON) === '1' && !!keys
    document.documentElement.classList.toggle('mine-on', on)
    document
      .querySelectorAll('[data-mine-toggle]')
      .forEach((b) => b.setAttribute('aria-pressed', String(get(ON) === '1')))
    document.querySelectorAll('.mine-who').forEach((w) => {
      if (w.querySelector('input')) return
      w.textContent = get(ON) === '1' && get(LOGIN) ? get(LOGIN) : ''
    })
    document
      .querySelectorAll('[data-key]')
      .forEach((el) => el.classList.toggle('not-mine', on && !keys.has(el.dataset.key)))
    // group counts follow what's shown
    document.querySelectorAll('details[data-k^="grp:"]').forEach((d) => {
      const count = d.querySelector(':scope > summary span:last-of-type')
      if (!count) return
      if (count.dataset.total === undefined) count.dataset.total = count.textContent
      const items = [...d.querySelectorAll('[data-key]')]
      count.textContent = on
        ? String(items.filter((x) => !x.classList.contains('not-mine')).length)
        : count.dataset.total
    })
  }

  function askLogin(who) {
    who.innerHTML =
      '<input class="mine-login" placeholder="your GitHub login" size="16" spellcheck="false">'
    const input = who.querySelector('input')
    input.focus()
    input.addEventListener('keydown', async (k) => {
      if (k.key === 'Escape') {
        set(ON, null)
        who.textContent = ''
        return apply()
      }
      if (k.key !== 'Enter' || !input.value.trim()) return
      set(LOGIN, input.value.trim())
      who.textContent = ''
      await refresh()
    })
  }

  async function refresh() {
    try {
      if (get(ON) === '1') await load()
    } catch (e) {
      document
        .querySelectorAll('.mine-who')
        .forEach((w) => (w.textContent = "couldn't load your assignments"))
    }
    apply()
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mine-toggle]')
    if (!b) return
    const on = get(ON) !== '1'
    set(ON, on ? '1' : null)
    if (on && !get(LOGIN)) return askLogin(b.parentElement.querySelector('.mine-who'))
    refresh()
  })
  document.addEventListener('DOMContentLoaded', refresh)
  // live updates replace the lists: re-apply (and refetch now and then)
  document.addEventListener('regions-swapped', refresh)
})()
