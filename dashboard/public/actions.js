// Approve from the report (the merge bot merges approved PRs), as the person viewing it. The GitHub
// token comes from the device flow (relayed by the server, which keeps
// nothing) and lives only in this browser: this tab by default, or this
// computer if "remember" is ticked. Every API call goes from this browser
// straight to api.github.com.
;(() => {
  const el = document.getElementById('gh')
  if (!el) return
  const { repo, number: num } = el.dataset
  // The commit this page shows; read each time (a live update refreshes it).
  let head = el.dataset.head
  // The commit the owner has looked at: the one the page opened on, or one
  // they accepted after a live update moved the page on. An approval is only
  // ever of this commit, never of one a live update swapped in unseen.
  let seen = head
  new MutationObserver(() => {
    if (el.dataset.head !== head) {
      head = el.dataset.head
      render().catch(() => {})
    }
  }).observe(el, {
    attributes: true,
    attributeFilter: ['data-head', 'data-approved-by', 'data-approval-stale'],
  })
  const KEY = 'gh-token'
  const store = {
    get: () => sessionStorage.getItem(KEY) || localStorage.getItem(KEY),
    set: (t, remember) => (remember ? localStorage : sessionStorage).setItem(KEY, t),
    clear: () => {
      sessionStorage.removeItem(KEY)
      localStorage.removeItem(KEY)
    },
  }
  const esc = (s) =>
    String(s).replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
    )
  const api = (path, opts = {}) =>
    fetch('https://api.github.com/' + path, {
      ...opts,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer ' + store.get(),
        'x-github-api-version': '2022-11-28',
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
      },
    })
  const say = (text, cls = '') => {
    const m = el.querySelector('.gmsg')
    if (m) {
      m.className = 'gmsg ' + cls
      m.textContent = text
    }
  }

  let polling = null
  let me = ''
  // Who has approved, as the server knows it (an approval made here included).
  const approvedBy = () => el.dataset.approvedBy || ''
  // "✓ approved by" with each approver's picture and name.
  // Stale: the approval came before the latest push.
  const approvedPill = () =>
    `<span class="gok${el.dataset.approvalStale ? ' stale' : ''}"${el.dataset.approvalStale ? ' title="approved before the latest push"' : ''}>${el.dataset.approvalStale ? '⚠ approved before the latest push, by' : '✓ approved by'} ${approvedBy()
      .split(',')
      .filter(Boolean)
      .map(
        (l) =>
          `<span class="gby"><img class="av" src="https://github.com/${encodeURIComponent(l)}.png?size=40" alt=""> ${esc(l)}</span>`,
      )
      .join(', ')}</span>`

  // The latest community-review safety read on this PR (worker-skills/
  // community-review, §1): its first line names the commit it read, and its
  // verdict says whether CI is safe to run. Only a maintainer's comment
  // counts, so the PR's author can't post one.
  const READ = /^\*\*Community review: safety read\*\* at `([0-9a-f]{7,40})`/
  async function safetyRead() {
    let found = null
    for (let page = 1; page <= 10; page++) {
      const r = await api(`repos/${repo}/issues/${num}/comments?per_page=100&page=${page}`)
      const list = await r.json().catch(() => [])
      if (!r.ok || !Array.isArray(list)) return found
      for (const c of list) {
        const m = READ.exec(c.body ?? '')
        if (!m || !['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)) continue
        found = { sha: m[1], url: c.html_url, safe: /\*\*safe to run CI\*\*/.test(c.body) }
      }
      if (list.length < 100) break
    }
    // A short sha names the head only if it is a prefix of it.
    if (found && head.startsWith(found.sha)) found.sha = head
    return found
  }

  // Approve only what's on screen: ask GitHub for the PR's head right now. If
  // it has moved past the commit this page shows, don't approve: have the
  // server collect it (the page then updates in place) and say so.
  async function liveHead() {
    const r = await api(`repos/${repo}/pulls/${num}`)
    const j = await r.json().catch(() => ({}))
    return j.head?.sha ?? null
  }
  async function headMoved(b) {
    if (head !== seen) {
      say('', '')
      const m = el.querySelector('.gmsg')
      if (m) {
        m.className = 'gmsg bad'
        m.innerHTML = `New commits since you opened this page: <a href="https://github.com/${esc(repo)}/compare/${esc(seen)}...${esc(head)}" target="_blank" rel="noopener">${esc(seen.slice(0, 7))}…${esc(head.slice(0, 7))}</a>. Look at them, then click again to approve ${esc(head.slice(0, 7))}.`
      }
      seen = head
      b.disabled = false
      return true
    }
    const live = await liveHead()
    if (!live || live === head) return false
    say(
      `This PR moved to ${live.slice(0, 7)} since this page was drawn (it shows ${head.slice(0, 7)}). Updating the page: look at the new commits, then approve.`,
      'bad',
    )
    b.disabled = true
    await fetch(location.pathname.replace(/\/diff$/, '') + '/refresh', { method: 'POST' }).catch(
      () => {},
    )
    return true
  }

  // The comment panel floats at the bottom of the window, so the report
  // scrolls behind it. The draft is kept per PR in this tab, and while the
  // panel is open the live updates hold off reloading the page.
  const DRAFT = 'comment-draft:' + repo + '#' + num
  function openComment() {
    let box = document.querySelector('.gcomment')
    if (box) return box.querySelector('textarea').focus()
    box = document.createElement('div')
    box.className = 'gcomment'
    box.innerHTML = `<div class="gch"><b>Comment on #${esc(num)}</b><span>Markdown · ⌘/Ctrl+Enter posts · Esc closes</span><button class="glink" data-c="close" title="close (the draft is kept)">✕</button></div>
      <textarea rows="4" placeholder="Write a comment…"></textarea>
      <div class="gcrow"><button class="gbtn primary" data-c="post">post comment</button><button class="glink" data-c="discard">discard</button><span class="gmsg"></span></div>`
    document.body.appendChild(box)
    document.body.classList.add('commenting')
    const ta = box.querySelector('textarea')
    try {
      ta.value = sessionStorage.getItem(DRAFT) || ''
    } catch {}
    const close = () => {
      box.remove()
      document.body.classList.remove('commenting')
      document.dispatchEvent(new Event('comment-closed'))
    }
    const msg = (t, cls = '') => {
      const m = box.querySelector('.gmsg')
      m.className = 'gmsg ' + cls
      m.textContent = t
    }
    ta.addEventListener('input', () => {
      try {
        sessionStorage.setItem(DRAFT, ta.value)
      } catch {}
    })
    ta.addEventListener('keydown', (k) => {
      if (k.key === 'Enter' && (k.metaKey || k.ctrlKey)) box.querySelector('[data-c=post]').click()
      if (k.key === 'Escape') close()
    })
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-c]')
      if (!b || b.disabled) return
      if (b.dataset.c === 'close') return close()
      if (b.dataset.c === 'discard') {
        try {
          sessionStorage.removeItem(DRAFT)
        } catch {}
        return close()
      }
      const text = ta.value.trim()
      if (!text) return ta.focus()
      b.disabled = true
      b.textContent = 'posting…'
      const r = await api(`repos/${repo}/issues/${num}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: text }),
      })
      const j = await r.json().catch(() => ({}))
      if (r.ok) {
        try {
          sessionStorage.removeItem(DRAFT)
        } catch {}
        close()
        return say('Commented.', 'ok')
      }
      b.disabled = false
      b.textContent = 'post comment'
      msg('Not posted: ' + (j.message || r.status), 'bad')
    })
    ta.focus()
  }

  async function render() {
    if (!store.get()) {
      el.innerHTML = `<button class="gbtn" data-a="signin">sign in with GitHub</button>
        <label class="rem"><input type="checkbox" id="gh-rem"> remember on this computer</label>
        <span class="gmsg"></span>`
      return
    }
    const whoami = await api('user')
    if (whoami.status === 401) {
      store.clear()
      return render()
    }
    const u = await whoami.json()
    me = u.login
    try {
      localStorage.setItem('gh-login', me) // for "mine only"
    } catch {}
    if (el.dataset.kind === 'issue') {
      el.innerHTML = `<button class="gbtn" data-a="comment">comment</button>
        <button class="glink" data-a="signout" title="signed in as ${esc(u.login)}">sign out</button>
        <span class="gmsg"></span>`
      try {
        if (sessionStorage.getItem(DRAFT)) openComment()
      } catch {}
      return
    }
    const pr = await api(`repos/${repo}/pulls/${num}`).then((r) => r.json())
    const own = pr.user?.login === u.login
    const open = pr.state === 'open'
    const ciBtn =
      el.dataset.needsCi && open
        ? `<button class="gbtn primary" data-a="approve-ci" title="Approve the CI runs GitHub is holding for this fork PR (at ${head.slice(0, 7)}), only if the latest safety read covers that commit and calls it safe">approve CI</button>`
        : ''
    el.innerHTML = `${ciBtn}      ${approvedBy() ? approvedPill() + (open && !own ? `<button class="gbtn" data-a="reapprove" title="Approve again at ${head.slice(0, 7)}, e.g. after new commits">reapprove</button>` : '') : `<button class="gbtn" data-a="approve" ${!open || own ? 'disabled' : ''} title="${own ? 'GitHub does not let you approve your own PR' : 'Approve this PR at ' + head.slice(0, 7)}">approve</button>`}
      <button class="gbtn" data-a="comment" ${open ? '' : 'disabled'}>comment</button>
      <button class="glink" data-a="signout" title="signed in as ${esc(u.login)}">sign out</button>
      <span class="gmsg"></span>`
    try {
      if (sessionStorage.getItem(DRAFT)) openComment()
    } catch {}
  }

  // Nothing automatic: show the code with a copy button and the link.
  async function signin() {
    const remember = el.querySelector('#gh-rem')?.checked
    const r = await fetch('/auth/device', { method: 'POST' })
    const d = await r.json()
    if (!r.ok || !d.device_code)
      return say(
        d.error === 'no_client_id'
          ? 'No GitHub client id is configured on the server yet.'
          : 'GitHub refused: ' + (d.error_description || d.error || r.status),
        'bad',
      )
    el.innerHTML = `<span class="gcode" title="your one-time code">${esc(d.user_code)}</span>
      <button class="gbtn" data-a="copy" data-code="${esc(d.user_code)}">copy</button>
      <a class="gbtn" href="${esc(d.verification_uri)}" target="_blank" rel="noopener">${esc(d.verification_uri.replace('https://', ''))} ↗</a>
      <span class="gmsg">paste it there, then approve · waiting…</span>
      <button class="glink" data-a="cancel">cancel</button>`
    let every = (d.interval || 5) * 1000
    const until = Date.now() + (d.expires_in || 900) * 1000
    const tick = async () => {
      if (Date.now() > until) return say('The code expired; sign in again.', 'bad')
      const t = await (
        await fetch('/auth/token', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ device_code: d.device_code }),
        })
      ).json()
      if (t.access_token) {
        polling = null
        store.set(t.access_token, remember)
        return render()
      }
      if (t.error === 'slow_down') every += 5000
      else if (t.error !== 'authorization_pending')
        return say('Sign-in failed: ' + (t.error_description || t.error), 'bad')
      polling = setTimeout(tick, every)
    }
    polling = setTimeout(tick, every)
  }

  // The entry after this PR in the rail's Open PRs group (the same order as
  // the index), or null when it's the last one or isn't in that group.
  // The next PR across the Ready and Open groups (the same order as the
  // index), or null at the end or when this PR isn't in them.
  function nextOpen() {
    const cur = document.querySelector('.rail a.rp.on')
    const list = [
      ...document.querySelectorAll(
        '.rail .rgrp.g-ready a.rp, .rail .rgrp.g-ci a.rp, .rail .rgrp.g-issues a.rp, .rail .rgrp.g-open a.rp',
      ),
    ]
    const i = list.indexOf(cur)
    return i >= 0 && list[i + 1] ? list[i + 1].getAttribute('href') : null
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]')
    if (!b || b.disabled) return
    const a = b.dataset.a
    if (a === 'signin') return signin()
    if (a === 'copy') {
      try {
        await navigator.clipboard.writeText(b.dataset.code)
        b.textContent = 'copied'
      } catch {
        b.textContent = 'select the code'
      }
      return setTimeout(() => (b.textContent = 'copy'), 2000)
    }
    if (a === 'cancel') {
      clearTimeout(polling)
      return render()
    }
    if (a === 'signout') {
      store.clear()
      return render()
    }
    if (a === 'comment') return openComment()
    if (a === 'approve-ci') {
      // GitHub holds a fork PR's workflow runs until a maintainer approves
      // them: approve the newest waiting run of each workflow at this head.
      b.disabled = true
      // Approving CI runs this commit's code: only the commit the owner saw.
      if (await headMoved(b)) return
      // ...and only a commit the latest safety read covered and called safe
      // (owner, 2026-12-03: twice the run was approved on a commit pushed
      // after the read).
      const read = await safetyRead()
      if (!read || read.sha !== head || !read.safe) {
        b.disabled = false
        const m = el.querySelector('.gmsg')
        if (m) {
          m.className = 'gmsg bad'
          m.innerHTML = !read
            ? `No safety read on this PR yet. Approve CI after the review box posts one for ${esc(head.slice(0, 7))}.`
            : read.sha !== head
              ? `The latest <a href="${esc(read.url)}" target="_blank" rel="noopener">safety read</a> is of ${esc(read.sha.slice(0, 7))}, not ${esc(head.slice(0, 7))}: <a href="https://github.com/${esc(repo)}/compare/${esc(read.sha)}...${esc(head)}" target="_blank" rel="noopener">these commits</a> are unread. Wait for a read of ${esc(head.slice(0, 7))}.`
              : `The <a href="${esc(read.url)}" target="_blank" rel="noopener">safety read</a> of ${esc(head.slice(0, 7))} doesn't say it's safe to run CI.`
        }
        return
      }
      b.textContent = 'approving CI…'
      const res = await api(`repos/${repo}/actions/runs?head_sha=${head}&per_page=100`)
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        b.disabled = false
        b.textContent = 'approve CI'
        return say("Couldn't list the CI runs: " + (j.message || res.status), 'bad')
      }
      const waiting = (j.workflow_runs ?? []).filter(
        (w) =>
          w.conclusion === 'action_required' ||
          w.status === 'action_required' ||
          w.status === 'waiting',
      )
      const newest = new Map()
      for (const w of waiting)
        if (!newest.has(w.name) || newest.get(w.name).created_at < w.created_at)
          newest.set(w.name, w)
      if (!newest.size) {
        b.textContent = 'approve CI'
        b.disabled = false
        return say(`No CI runs are waiting for approval at ${head.slice(0, 7)}.`, '')
      }
      const done = [],
        failed = []
      for (const w of newest.values()) {
        const r = await api(`repos/${repo}/actions/runs/${w.id}/approve`, { method: 'POST' })
        ;(r.ok ? done : failed).push(
          w.name + (r.ok ? '' : ` (${(await r.json().catch(() => ({}))).message || r.status})`),
        )
      }
      b.textContent = failed.length ? 'approve CI' : 'CI approved ✓'
      b.disabled = !failed.length
      await fetch(location.pathname.replace(/\/diff$/, '') + '/refresh', { method: 'POST' }).catch(
        () => {},
      )
      return say(
        (done.length
          ? `Approved ${done.length} CI run${done.length > 1 ? 's' : ''}: ${done.join(', ')}.`
          : '') + (failed.length ? ` Not approved: ${failed.join(', ')}.` : ''),
        failed.length ? 'bad' : 'ok',
      )
    }
    if (a === 'reapprove') {
      // A fresh approval at the current head; stay on this PR.
      b.disabled = true
      if (await headMoved(b)) return
      const r = await api(`repos/${repo}/pulls/${num}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ event: 'APPROVE', commit_id: head }),
      })
      const j = await r.json().catch(() => ({}))
      b.disabled = false
      if (!r.ok)
        return say(
          'Not re-approved: ' +
            (j.message || r.status) +
            (j.errors ? ' — ' + j.errors.join('; ') : ''),
          'bad',
        )
      if (!approvedBy().split(',').includes(me))
        el.dataset.approvedBy = [approvedBy(), me].filter(Boolean).join(',')
      el.dataset.approvalStale = ''
      el.querySelector('.gok').outerHTML = approvedPill()
      say(`Re-approved at ${head.slice(0, 7)}.`, 'ok')
      await fetch(location.pathname.replace(/\/diff$/, '') + '/approved', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ login: me }),
      }).catch(() => {})
      return
    }
    if (a === 'approve') {
      b.disabled = true
      if (await headMoved(b)) return
      const r = await api(`repos/${repo}/pulls/${num}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ event: 'APPROVE', commit_id: head }),
      })
      const j = await r.json().catch(() => ({}))
      b.disabled = false
      if (!r.ok)
        return say(
          'Not approved: ' +
            (j.message || r.status) +
            (j.errors ? ' — ' + j.errors.join('; ') : ''),
          'bad',
        )
      // Where to go next: the PR below this one in the Open PRs list, taken
      // before the list changes.
      const next = nextOpen()
      el.dataset.approvedBy = [approvedBy(), me].filter(Boolean).join(',')
      b.outerHTML = approvedPill()
      say(next ? 'Opening the next PR…' : '', 'ok')
      // Tell the server now, so every page shows it without waiting for GitHub's next poll.
      await fetch(location.pathname.replace(/\/diff$/, '') + '/approved', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ login: me }),
      }).catch(() => {})
      if (next) setTimeout(() => location.assign(next), 700)
      return
    }
  })

  // If GitHub can't be reached, say so instead of leaving the row blank.
  render().catch((e) => {
    el.innerHTML = `<span class="gmsg bad">Couldn't reach GitHub: ${esc(e.message || e)}</span> <button class="glink" data-a="signout">sign out</button>`
  })
})()
