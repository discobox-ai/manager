import { statSync } from 'node:fs'

import type { Handle, RemixNode } from 'remix/component'
import { unsafeHTML } from 'remix/component'

import { renderAdr } from '../adr.ts'
import { renderMarkdown, type LinkCtx } from '../markdown.ts'
import {
  approvalStale,
  fileAnchor,
  isAnswered,
  isApproved,
  mergeBotHold,
  needsCiApproval,
  issueKey,
  issueExternallyBlocked,
  prExternallyBlocked,
  issueHref,
  issueNeeds,
  type WaitingIssue,
  type TimelineEvent,
  listVersion,
  mergeScoreOf,
  reviewGuideOf,
  suggestedFiles,
  prHref,
  prKey,
  readiness,
  reportVersion,
  stage,
  type Stage,
  type Check,
  type ConversationItem,
  type PrStatus,
  type FileEntry,
  type InlineComment,
  type Issue,
  type Report,
  type SigChange,
} from '../data.ts'
import { fileDiff, plainDiff } from '../filediff.ts'
import { OWNER } from '../config.ts'
import { groupsOf, type Entry } from '../groups.ts'
import { isIssueSnoozed, isSnoozed, snoozedAt } from '../snooze.ts'
import { fileKey, hunkKey, isReviewed } from '../reviewed.ts'
import { Chunks } from './rows.tsx'
import { Document } from './document.tsx'

const FONTS =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&display=swap'

// Each section's "expand all" / "collapse all": every file in it opens or
// closes (unchanged-line folds stay folded). The buttons sit
// inside the section's <summary>, so they keep the click from toggling it.
const DRILL_JS = `document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-x]')
  if (!b) return
  e.preventDefault()
  e.stopPropagation()
  const sec = b.closest('details.sec')
  const open = b.dataset.x === 'open'
  if (open) sec.open = true
  sec.querySelectorAll('details.file').forEach((d) => { d.open = open })
})`

// Theme: light, dark, or the system's. Applied in <head> before the page
// paints, so a saved choice never flashes the other theme.
const THEME_HEAD_JS = `try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t } catch {}`
const THEME_JS = `(() => {
  const root = document.documentElement
  const btns = [...document.querySelectorAll('.theme button')]
  const show = () => { const t = root.dataset.theme || 'system'; btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t))) }
  btns.forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.t
    if (t === 'system') delete root.dataset.theme; else root.dataset.theme = t
    try { t === 'system' ? localStorage.removeItem('theme') : localStorage.setItem('theme', t) } catch {}
    show()
  }))
  show()
})()`

// Live updates. The server says which PR changed (and a version check
// catches anything missed: on reconnect, on returning to the tab, every
// minute). The page then fetches its new HTML and swaps in its regions
// (data-region) in place: open sections stay open by name (data-k), the scroll
// position stays, and the signed-in row and any comment being written are
// kept. If that fails it falls back to a reload that restores the same state.
const LIVE_JS = `(() => {
  const live = document.getElementById('live')
  const KEY = live.dataset.key
  let version = live.dataset.version
  const SAVE = 'live:' + location.pathname + location.search
  const openKeys = (root) => [...root.querySelectorAll('details[data-k]')].filter((d) => d.open).map((d) => d.dataset.k)
  const applyOpen = (root, keys) => { const want = new Set(keys); root.querySelectorAll('details[data-k]').forEach((d) => { d.open = want.has(d.dataset.k) }) }
  try {
    const st = JSON.parse(sessionStorage.getItem(SAVE) || 'null')
    if (st) {
      sessionStorage.removeItem(SAVE)
      applyOpen(document, st.open)
      st.boxes.forEach(([id, on]) => { const el = document.getElementById(id); if (el) el.checked = on })
      requestAnimationFrame(() => scrollTo(0, st.y))
    }
  } catch {}
  const hardReload = () => {
    try { sessionStorage.setItem(SAVE, JSON.stringify({ y: scrollY, open: openKeys(document), boxes: [...document.querySelectorAll('input[type=checkbox][id]')].map((b) => [b.id, b.checked]) })) } catch {}
    location.reload()
  }
  let busy = false, again = false, againOnly = null
  // only: swap just these regions (e.g. the rail when another PR changed)
  async function update(only) {
    if (busy) { again = true; againOnly = only && againOnly !== undefined ? only : undefined; return }
    busy = true
    try {
      const html = await (await fetch(location.href, { cache: 'no-store' })).text()
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const next = doc.getElementById('live')
      const regions = [...document.querySelectorAll('[data-region]')].filter((r) => !only || only.includes(r.dataset.region))
      if (!next || regions.some((r) => !doc.querySelector('[data-region="' + r.dataset.region + '"]'))) return hardReload()
      const open = openKeys(document)
      const gh = document.getElementById('gh')
      for (const old of regions) {
        const fresh = document.importNode(doc.querySelector('[data-region="' + old.dataset.region + '"]'), true)
        // keep the signed-in row as it is (its script already ran)
        const slot = fresh.querySelector('#gh')
        if (slot && gh && old.contains(gh)) { for (const k of ['head', 'approvedBy', 'approvalStale']) if (slot.dataset[k] !== undefined) gh.dataset[k] = slot.dataset[k]; slot.replaceWith(gh) }
        old.replaceWith(fresh)
        // inline scripts in a swapped region (contents tracking, diagrams) run again
        fresh.querySelectorAll('script').forEach((s) => { const n = document.createElement('script'); [...s.attributes].forEach((a) => n.setAttribute(a.name, a.value)); n.textContent = s.textContent; s.replaceWith(n) })
      }
      applyOpen(document, open)
      document.dispatchEvent(new Event('regions-swapped'))
      if (!only) {
        document.title = doc.title
        version = next.dataset.version
      }
    } catch (e) {
      return hardReload()
    } finally {
      busy = false
      if (again) { const o = againOnly; again = false; againOnly = null; update(o || undefined) }
    }
  }
  let t, owed = false
  const changed = () => {
    clearTimeout(t)
    // Don't touch the page under a comment being written.
    if (document.querySelector('.gcomment')) { owed = true; return }
    t = setTimeout(update, 400)
  }
  document.addEventListener('comment-closed', () => { if (owed) { owed = false; changed() } })
  const check = () => fetch('/version?key=' + encodeURIComponent(KEY), { cache: 'no-store' }).then((r) => r.json()).then((d) => { if (d.v && d.v !== version) changed() }).catch(() => {})
  // Poll for changes (a held event stream per tab ran the browser out of its
  // six connections to this server, and new loads hung at "pending").
  let since = 0
  const handle = (key) => { if (KEY === '*' || key === KEY) changed(); else otherChanged() }
  async function poll() {
    try {
      const d = await (await fetch('/changes?key=' + encodeURIComponent(KEY) + '&since=' + since, { cache: 'no-store' })).json()
      if (since === 0 || d.reset) check()
      else d.keys.forEach(handle)
      since = d.seq
    } catch {}
    setTimeout(poll, document.hidden ? 15000 : 4000)
  }
  poll()
  // Another PR changed: a report keeps its rail (the PR lists) current.
  let rt
  const otherChanged = () => { if (!document.querySelector('[data-region="rail"]')) return; clearTimeout(rt); rt = setTimeout(() => update(['rail']), 2000) }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
  setInterval(check, 60000)
})()`

// A public file's URL with its modification time, so an edited file is a new
// URL and no browser keeps serving itself a stale copy.
export function asset(name: string): string {
  try {
    return `/${name}?v=${statSync(`public/${name}`).mtimeMs.toString(36)}`
  } catch {
    return `/${name}`
  }
}

// Folded list groups are remembered in this browser, and applied again on
// every load (live updates keep them through data-k).
const GROUPS_JS = `(() => {
  const KEY = 'folded-groups'
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] } }
  const apply = () => { const f = new Set(read()); document.querySelectorAll('details[data-k^="grp:"]').forEach((d) => { if (f.has(d.dataset.k)) d.open = false }) }
  document.addEventListener('DOMContentLoaded', () => { apply(); document.querySelector('.rail a.rp.on')?.scrollIntoView({ block: 'center' }) })
  document.addEventListener('regions-swapped', apply)
  document.addEventListener('toggle', (e) => {
    const d = e.target
    if (!(d instanceof HTMLDetailsElement) || !d.dataset.k?.startsWith('grp:')) return
    const f = new Set(read()); d.open ? f.delete(d.dataset.k) : f.add(d.dataset.k)
    try { localStorage.setItem(KEY, JSON.stringify([...f])) } catch {}
  }, true)
})()`

export function Shell(
  handle: Handle<{
    title: string
    children: RemixNode
    wide?: boolean
    bare?: boolean
    live?: string
    version?: string
  }>,
) {
  return () => (
    <Document
      title={handle.props.title}
      head={
        <>
          <link rel="stylesheet" href={FONTS} />
          <script innerHTML={unsafeHTML(THEME_HEAD_JS)} />
          <link rel="stylesheet" href={asset('report.css')} />
          <script innerHTML={unsafeHTML(DRILL_JS)} />
          <script innerHTML={unsafeHTML(GROUPS_JS)} />
          <script src={asset('mine.js')} defer></script>
          <script src={asset('review.js')} defer></script>
          <script src={asset('lightbox.js')} defer></script>
        </>
      }
    >
      <div class="theme" role="group" aria-label="Theme">
        <button type="button" data-t="light" title="Light" aria-pressed="false">
          ☀
        </button>
        <button type="button" data-t="system" title="Match the system" aria-pressed="false">
          ◐
        </button>
        <button type="button" data-t="dark" title="Dark" aria-pressed="false">
          ☾
        </button>
      </div>
      <script innerHTML={unsafeHTML(THEME_JS)} />
      {handle.props.live ? (
        <div
          id="live"
          data-key={handle.props.live}
          data-version={handle.props.version ?? ''}
          hidden
        ></div>
      ) : null}
      {handle.props.live ? <script innerHTML={unsafeHTML(LIVE_JS)} /> : null}
      {handle.props.bare ? (
        handle.props.children
      ) : (
        <div class={handle.props.wide ? 'wrap wide' : 'wrap'} data-region="main">
          {handle.props.children}
        </div>
      )}
    </Document>
  )
}

function Stat(handle: Handle<{ r: Report }>) {
  return () => {
    const r = handle.props.r
    const s = r.status
      ? r.status.merged
        ? 'merged'
        : r.status.closed
          ? 'closed'
          : r.status.draft
            ? 'draft'
            : 'open'
      : r.draft
        ? 'draft'
        : r.state
    return (
      <>
        <span class={`state ${s}`}>{s}</span>
        {r.adrFile ? <span class="state adr">ADR</span> : null}
        <span>
          <span class="plus">+{r.additions}</span> <span class="minus">−{r.deletions}</span>
        </span>
        <span>{r.files.length} files</span>
      </>
    )
  }
}

export function IndexPage(handle: Handle<{ reports: Report[]; issues: WaitingIssue[] }>) {
  return () => (
    <Shell
      title="Dashboard"
      live="*"
      version={listVersion(handle.props.reports, handle.props.issues)}
    >
      <h1 class="idx-h">
        Dashboard <MineToggle />
        <a class="dec-link" href="/decisions">
          decision round →
        </a>
      </h1>
      {groupsOf(handle.props.reports, handle.props.issues)
        .map((g) => [g, g.entries] as const)
        .map(([g, list]) => (
          <details class="igrp" open data-k={`grp:index:${g.key}`}>
            <summary class="idx-g">
              <span class="chev"></span>
              {g.title} <span>{list.length}</span>
            </summary>
            {list.length ? (
              <table class="idx-t">
                <tbody>
                  {list.map((e) => {
                    if (e.kind === 'issue') return <IssueRow i={e.i} />
                    const r = e.r
                    const st = r.status
                    const state = st
                      ? st.merged
                        ? 'merged'
                        : st.closed
                          ? 'closed'
                          : st.draft
                            ? 'draft'
                            : 'open'
                      : r.state
                    return (
                      <tr data-key={prKey(r.repo, r.number)}>
                        <td class="n">
                          <a href={prHref(r)}>
                            {r.repo.endsWith('/discobox') ? '' : r.repo.split('/')[1]}#{r.number}
                          </a>
                        </td>
                        <td class="t">
                          <a href={prHref(r)}>{r.title}</a>
                        </td>
                        <td>
                          <span class={`state ${state}`}>{state}</span>
                        </td>
                        <td class="ck">
                          <StageMark r={r} />
                        </td>
                        <td class="ms">
                          <ScoreChip r={r} />
                        </td>
                        <td class="d">
                          <span class="plus">+{r.additions}</span>{' '}
                          <span class="minus">−{r.deletions}</span>
                        </td>
                        <td class="d">{r.files.length}f</td>
                        <td class="d">{day(r.createdAt)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <p class="idx-none">none</p>
            )}
          </details>
        ))}
    </Shell>
  )
}

export function ReportPage(
  handle: Handle<{
    report: Report
    open?: string[]
    others?: Report[]
    issues?: WaitingIssue[]
    analysing?: boolean
    failed?: string
  }>,
) {
  return () => {
    const r = handle.props.report
    const a = r.analysis
    const isAdr = !!r.adrFile
    const adr = isAdr ? adrView(r) : null
    return (
      <Shell
        title={`#${r.number} ${r.title}`}
        bare
        live={prKey(r.repo, r.number)}
        version={reportVersion(r)}
      >
        <div class="tri">
          <input
            type="checkbox"
            id="t-issue"
            hidden
            checked={handle.props.open?.includes('issue')}
          />
          <input type="checkbox" id="t-pr" hidden checked={handle.props.open?.includes('pr')} />
          <PrRail
            reports={handle.props.others ?? []}
            issues={handle.props.issues ?? []}
            current={r}
            toc={adr?.toc ?? []}
          />
          {r.issue ? (
            <IssueColumn issue={r.issue} ctx={{ repo: r.repo, sha: 'main' }} />
          ) : (
            <aside class="col left" data-region="issue"></aside>
          )}
          <div class="wrap mid" data-region="mid">
            <div class="top">
              <a href="/">← reports</a>
              {r.issue ? (
                <label for="t-issue" class="tg tg-issue" title="show/hide the issue">
                  ◧ #{r.issue.number} <span>{r.issue.relation}</span>
                </label>
              ) : null}
              <Stat r={r} />
              <span class="by">
                {r.issue && r.issue.author !== r.author ? (
                  <Avatar
                    login={r.issue.author}
                    title={`filed #${r.issue.number}: ${r.issue.author}`}
                  />
                ) : null}
                <Avatar
                  login={r.author}
                  title={
                    r.issue?.author === r.author
                      ? `filed #${r.issue.number} and opened the PR: ${r.author}`
                      : `opened the PR: ${r.author}`
                  }
                />
                {r.author}
              </span>
              {r.box ? (
                <>
                  <a class="box" href={r.box.address} title={`filed from ${r.box.address}`}>
                    {r.box.id}
                  </a>
                  <button
                    type="button"
                    class="box-copy"
                    data-copy={r.box.id}
                    title={`copy ${r.box.id}`}
                  >
                    copy
                  </button>
                </>
              ) : null}
              <label for="t-pr" class="tg tg-pr" title="show/hide the PR">
                PR #{r.number} ◨
              </label>
            </div>
            <h1>{r.title}</h1>
            {a.quip ? <div class="quip">{a.quip}</div> : null}
            {r.status && !r.status.merged && !r.status.closed ? (
              <>
                <div class="act">
                  <div class="snz" data-snooze={`${prHref(r)}/snooze`}>
                    {isSnoozed(r) ? (
                      <>
                        <span class="snz-on" title={`snoozed ${day(snoozedAt(r)!)}`}>
                          ☾ snoozed · back when it changes
                        </span>
                        <button type="button" class="glink" data-snz="off">
                          unsnooze
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        class="gbtn"
                        data-snz="on"
                        title="Set this PR aside until something happens on it: a new commit, comment, review, label…"
                      >
                        snooze
                      </button>
                    )}
                  </div>
                  <div
                    class="gh"
                    id="gh"
                    data-repo={r.repo}
                    data-number={String(r.number)}
                    data-head={r.headSha}
                    data-approved-by={isApproved(r) ? OWNER : ''}
                    data-approval-stale={approvalStale(r) ? '1' : ''}
                    data-needs-ci={needsCiApproval(r) ? '1' : ''}
                  ></div>
                </div>
                <script src={asset('actions.js')} defer></script>
              </>
            ) : null}
            <MergeScoreBox r={r} />
            <SuggestedReview r={r} />
            {!a.pending && handle.props.failed ? (
              <div class="pending small failed">
                Updating the summary failed: {handle.props.failed}
              </div>
            ) : null}
            {!a.pending && handle.props.analysing ? (
              <div class="pending small">
                <span class="spin"></span>Updating the summary for the new commits…
              </div>
            ) : null}
            {r.status ? (
              <StatusStrip
                st={r.status}
                stage={stage(r)}
                hold={isApproved(r) ? mergeBotHold(r) : null}
                ready={readiness(r)}
                inReview={[...(r.status.labels ?? []), ...(r.issue?.labels ?? [])].includes(
                  'status/in-review',
                )}
                staleFrom={
                  a.meta.headSha && a.meta.headSha !== r.headSha ? a.meta.headSha : undefined
                }
              />
            ) : null}
            {a.pending && handle.props.failed ? (
              <p class="pending failed">
                The summary failed: {handle.props.failed}. It is tried again in 30 minutes, or when
                the PR changes.
              </p>
            ) : a.pending ? (
              <p class="pending">
                <span class="spin"></span>Summarizing this PR… the page fills in by itself in about
                10 seconds.
              </p>
            ) : Array.isArray(a.summary) ? (
              <dl class="brief">
                {a.summary.map((x) => (
                  <>
                    <dt>{x.label}</dt>
                    <dd>
                      <Inline text={x.text} />
                    </dd>
                  </>
                ))}
              </dl>
            ) : (
              <p class="lede">
                <Inline text={a.summary ?? a.headline} />
              </p>
            )}

            {a.background ? (
              <section>
                <h2>Background</h2>
                <p class="bg">
                  <Inline text={a.background} />
                </p>
              </section>
            ) : null}

            {adr ? <AdrSection report={r} view={adr} /> : null}
            <FilesSection report={r} open={handle.props.open?.includes('changes')} />

            <footer>
              {a.meta.provider ? `${a.meta.provider} · ` : ''}
              {a.meta.model} · {a.meta.seconds}s ·
              {typeof a.meta.costUsd === 'number' ? ` $${a.meta.costUsd.toFixed(2)} ·` : ''} head{' '}
              {r.headSha.slice(0, 7)}
            </footer>
          </div>
          <PrColumn report={r} />
        </div>
      </Shell>
    )
  }
}

// Render `code` spans from AI text.
export function Inline(handle: Handle<{ text: string }>) {
  return () => (
    <>
      {handle.props.text
        .split(/(`[^`]+`)/)
        .map((p) =>
          p.length > 1 && p.startsWith('`') && p.endsWith('`') ? <code>{p.slice(1, -1)}</code> : p,
        )}
    </>
  )
}

const BUCKETS: [string, string, (f: FileEntry) => boolean][] = [
  ['code', 'changes behaviour', (f) => f.bucket === 'code' && f.role !== 'mechanical'],
  [
    'mechanical',
    'renames, plumbing, call sites',
    (f) => f.bucket === 'code' && f.role === 'mechanical',
  ],
  ['tests', '', (f) => f.bucket === 'tests'],
  ['docs', '', (f) => f.bucket === 'docs'],
  ['skills', '', (f) => f.bucket === 'skills'],
  ['ci / build', '', (f) => f.bucket === 'ci-build'],
]

function PlusMinus(handle: Handle<{ add: number; del: number }>) {
  return () => (
    <span class="n">
      <span class="plus">+{handle.props.add}</span> <span class="minus">−{handle.props.del}</span>
    </span>
  )
}

// Section → file → declaration → chunks → unchanged lines, each a click deeper.
function FilesSection(handle: Handle<{ report: Report; open?: boolean }>) {
  return () => {
    const r = handle.props.report
    const open = !!handle.props.open
    const max = Math.max(...r.files.map((f) => f.additions + f.deletions))
    return (
      <section>
        <h2>
          Changes · <a href={`${prHref(r)}/diff`}>whole diff →</a>
        </h2>
        <div class="drill">
          {BUCKETS.map(([name, hint, test]) => {
            const fs = r.files.filter(test)
            if (!fs.length) return null
            return (
              <details class="dr sec" open={open} data-k={`sec:${name}`}>
                <summary>
                  <span class="chev"></span>
                  <b>{name}</b>
                  <span class="hint">
                    {fs.length} file{fs.length > 1 ? 's' : ''}
                    {hint ? ` · ${hint}` : ''}
                  </span>
                  <span class="sec-tools">
                    <button type="button" data-x="open">
                      expand all
                    </button>
                    <button type="button" data-x="close">
                      collapse all
                    </button>
                  </span>
                  <PlusMinus
                    add={fs.reduce((n, f) => n + f.additions, 0)}
                    del={fs.reduce((n, f) => n + f.deletions, 0)}
                  />
                </summary>
                <div class="dr-in">
                  {fs.map((f, i) => (
                    <DrillFile f={f} n={prHref(r)} max={max} open={open && i === 0} />
                  ))}
                </div>
              </details>
            )
          })}
        </div>
      </section>
    )
  }
}

function DrillFile(
  handle: Handle<{
    f: FileEntry
    n: string
    max: number
    open?: boolean
  }>,
) {
  return () => {
    const { f, n, max, open } = handle.props
    const i = f.path.lastIndexOf('/')
    const w = (x: number) => `${Math.max(x ? 4 : 0, (x / max) * 100)}%`
    // The same whole-file diff the diff page shows: highlighted, numbered,
    // unchanged runs folded.
    const has = f.baseContent != null || f.headContent != null
    // Counts and keys from a cheap unhighlighted diff; the highlighted one
    // is fetched when the file is opened (it was most of a big PR's page).
    const chunks = has ? plainDiff(f.path, f.baseContent ?? null, f.headContent ?? null) : []
    const fkey = fileKey(f.path, f.baseContent, f.headContent)
    const fileOn = isReviewed(fkey)
    const hunks = chunks
      .filter((c) => !c.fold && c.rows.some((r) => r.t !== 'ctx'))
      .map((c) => hunkKey(f.path, c.rows))
    const hunksOn = hunks.filter(isReviewed).length
    return (
      <details
        class={`dr file${fileOn ? ' frv' : ''}`}
        id={'d-' + fileAnchor(f.path)}
        open={open}
        data-k={`file:${f.path}`}
      >
        <summary>
          <span class="chev"></span>
          <span class="path">
            <span class="dir">{f.path.slice(0, i + 1)}</span>
            {f.path.slice(i + 1)}
            {f.status === 'added' ? (
              <span class="plus"> new</span>
            ) : f.status === 'removed' ? (
              <span class="minus"> deleted</span>
            ) : null}
          </span>
          <button
            type="button"
            class={`rv-f${fileOn ? ' on' : ''}`}
            data-rv={fkey}
            data-hunks={String(hunks.length)}
            aria-pressed={fileOn ? 'true' : 'false'}
            title="mark this file reviewed (it resets if the file changes)"
          >
            {fileOn ? '✓ reviewed' : hunks.length > 1 ? `${hunksOn}/${hunks.length}` : 'reviewed'}
          </button>
          <a class="whole" href={`${n}/diff#${fileAnchor(f.path)}`} title="whole file">
            ↗
          </a>
          <span class="bar">
            <i class="a" style={`width:${w(f.additions)}`}></i>
            <i class="d" style={`width:${w(f.deletions)}`}></i>
          </span>
          <PlusMinus add={f.additions} del={f.deletions} />
        </summary>
        <div class="dr-in">
          {f.why ? <div class="fmeta">{f.why}</div> : null}
          {has ? (
            <div class="lazy" data-src={`${n}/file?path=${encodeURIComponent(f.path)}`}>
              <div class="pending small">
                <span class="spin"></span>loading the diff…
              </div>
            </div>
          ) : (
            <div class="none">binary or too large to show</div>
          )}
        </div>
      </details>
    )
  }
}

const META_ORDER = ['Status', 'Date', 'Issue']

function adrView(r: Report) {
  const path = r.adrFile!.path
  return renderAdr(r.adrFile!.headContent!, r.analysis.adr?.annotations ?? [], {
    repo: r.repo,
    sha: r.headSha,
    dir: path.slice(0, path.lastIndexOf('/')),
    extraAdrs: r.files.filter((f) => /^docs\/adr\/.+\.md$/.test(f.path)).map((f) => f.path),
  })
}

function AdrSection(handle: Handle<{ report: Report; view: ReturnType<typeof adrView> }>) {
  return () => {
    const r = handle.props.report
    const path = r.adrFile!.path
    const { blocks } = handle.props.view
    const hasMermaid = blocks.some((b) => b.html.includes('class="mermaid"'))
    return (
      <section class="adr">
        <h2>
          The ADR ·{' '}
          <a href={`https://github.com/${r.repo}/blob/${r.headSha}/${path}`}>on GitHub →</a>
        </h2>
        <div class="legend">
          {['decision', 'consequence', 'rejected', 'open'].map((k) => (
            <span class={`k-${k}`}>{k}</span>
          ))}
        </div>
        <article class="prose">
          {blocks.map((b) =>
            b.meta ? (
              <dl class="adr-meta">
                {[...b.meta]
                  .sort(
                    (x, y) =>
                      (META_ORDER.indexOf(x.key) + 1 || 9) - (META_ORDER.indexOf(y.key) + 1 || 9),
                  )
                  .map((m) => (
                    <>
                      <dt>{m.key}</dt>
                      <dd
                        innerHTML={unsafeHTML(
                          m.key === 'Status'
                            ? m.html.replace(
                                /^(\w+)/,
                                (w) => `<b class="status-${w.toLowerCase()}">${w}</b>`,
                              )
                            : m.html,
                        )}
                      />
                    </>
                  ))}
              </dl>
            ) : (
              <div class="ab">
                <div class="md" innerHTML={unsafeHTML(b.html)} />
                <div class="margin">
                  {b.notes.map((n) => (
                    <div class={`mn k-${n.kind}`}>
                      <b>
                        {n.index + 1} · {n.kind}
                      </b>
                      <Inline text={n.note} />
                    </div>
                  ))}
                </div>
              </div>
            ),
          )}
        </article>
        {/* The ADR's diagrams are the PR author's text: Mermaid is served from
            this server's own pinned copy, and runs strict (no HTML labels,
            no scripts, no click handlers). */}
        {hasMermaid ? <script src="/vendor/mermaid.min.js" /> : null}
        {hasMermaid ? (
          <script
            innerHTML={unsafeHTML(
              "mermaid.initialize({ startOnLoad: true, securityLevel: 'strict', theme: (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark' ? 'dark' : 'neutral' })",
            )}
          />
        ) : null}
        <script innerHTML={unsafeHTML(TOC_JS)} />
      </section>
    )
  }
}

// Highlight the section being read in the contents list.
const TOC_JS = `(() => {
  const links = [...document.querySelectorAll('nav.toc a')]
  if (!links.length) return
  const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]))
  const io = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { links.forEach((a) => a.classList.remove('on')); byId.get(e.target.id)?.classList.add('on') }
  }, { rootMargin: '0px 0px -70% 0px' })
  byId.forEach((_a, id) => { const h = document.getElementById(id); if (h) io.observe(h) })
})()`

export const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export function Card(
  handle: Handle<{
    author: string
    at: string
    verb?: string
    badge?: RemixNode
    body: string
    // What links in the body resolve against: the repository, and the commit
    // relative links point at.
    ctx: LinkCtx
    first?: boolean
    children?: RemixNode
  }>,
) {
  return () => {
    const { author, at, verb = 'commented', badge, body, ctx, first, children } = handle.props
    return (
      <div class={`card ${first ? 'first' : ''}`}>
        <div class="card-h">
          <Avatar login={author} />
          <b>{author}</b> <span>{verb}</span> <span class="when">{day(at)}</span>
          {badge ?? null}
        </div>
        {body.trim() ? (
          <div class="md cmd card-b" innerHTML={unsafeHTML(renderMarkdown(body, ctx))} />
        ) : (
          <div class="card-b empty">No description provided.</div>
        )}
        {children ?? null}
      </div>
    )
  }
}

function Inline1(handle: Handle<{ c: InlineComment; replies: InlineComment[]; ctx: LinkCtx }>) {
  return () => {
    const { c, replies, ctx } = handle.props
    const hunk = c.hunk.split('\n').slice(-6)
    return (
      <div class="thread">
        <div class="thread-h">
          <code>{c.path}</code>
          <span>line {c.line}</span>
        </div>
        <pre class="hunk">
          {hunk.map((l) => (
            <div
              class={
                l.startsWith('+')
                  ? 'add'
                  : l.startsWith('-')
                    ? 'del'
                    : l.startsWith('@@')
                      ? 'hh'
                      : ''
              }
            >
              {l || ' '}
            </div>
          ))}
        </pre>
        {[c, ...replies].map((x) => (
          <div class="tc">
            <div class="cmeta">
              <Avatar login={x.author} small />
              <b>{x.author}</b> · {day(x.createdAt)}
            </div>
            <div class="md cmd" innerHTML={unsafeHTML(renderMarkdown(x.body, ctx))} />
          </div>
        ))}
      </div>
    )
  }
}

const REVIEW: Record<string, string> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'requested changes',
  COMMENTED: 'reviewed',
  DISMISSED: 'review dismissed',
}

function Conversation(
  handle: Handle<{ items: ConversationItem[]; events?: TimelineEvent[]; ctx: LinkCtx }>,
) {
  return () => (
    <>
      {[
        ...handle.props.items.map((it) => ({
          at: it.createdAt,
          it,
          ev: null as TimelineEvent | null,
        })),
        ...(handle.props.events ?? []).map((ev) => ({
          at: ev.at,
          it: null as ConversationItem | null,
          ev,
        })),
      ]
        .sort((a, b) => a.at.localeCompare(b.at))
        .map(({ it, ev }) => {
          if (ev) return <Event ev={ev} repo={handle.props.ctx.repo} />
          it = it!
          if (it.kind === 'comment')
            return (
              <Card author={it.author} at={it.createdAt} body={it.body} ctx={handle.props.ctx} />
            )
          const roots = it.comments.filter((c) => !c.inReplyTo)
          if (!it.body.trim() && !roots.length && it.state === 'COMMENTED') return null
          return (
            <Card
              ctx={handle.props.ctx}
              author={it.author}
              at={it.createdAt}
              verb={REVIEW[it.state] ?? it.state.toLowerCase()}
              badge={
                <span class={`rv ${it.state.toLowerCase()}`}>{REVIEW[it.state] ?? it.state}</span>
              }
              body={it.body}
            >
              {roots.map((c) => (
                <Inline1
                  c={c}
                  replies={it.comments.filter((x) => x.inReplyTo === c.id)}
                  ctx={handle.props.ctx}
                />
              ))}
            </Card>
          )
        })}
    </>
  )
}

function IssueColumn(handle: Handle<{ issue: Issue; ctx: LinkCtx }>) {
  return () => {
    const i = handle.props.issue
    return (
      <aside class="col left" data-region="issue">
        <div class="colin">
          <div class="ctop">
            <span>issue · {i.relation}</span>
            <label for="t-issue" class="x">
              ×
            </label>
          </div>
          <h3>
            <a href={i.url}>#{i.number}</a> {i.title}
          </h3>
          <div class="cmeta">
            <span class={`state ${i.state}`}>{i.state}</span> · {i.comments.length} comment
            {i.comments.length === 1 ? '' : 's'}
          </div>
          <div class="labels">
            {i.labels.map((l) => (
              <span>{l}</span>
            ))}
          </div>
          <div class="timeline">
            <Card
              author={i.author}
              at={i.createdAt}
              verb="opened"
              body={i.body}
              ctx={handle.props.ctx}
              first
            />
            {i.comments.map((c) => (
              <Card author={c.author} at={c.createdAt} body={c.body} ctx={handle.props.ctx} />
            ))}
          </div>
        </div>
      </aside>
    )
  }
}

function PrColumn(handle: Handle<{ report: Report }>) {
  return () => {
    const r = handle.props.report
    const conv = r.conversation ?? []
    const ctx = { repo: r.repo, sha: r.headSha }
    return (
      <aside class="col right" data-region="pr">
        <div class="colin">
          <div class="ctop">
            <span>pull request</span>
            <label for="t-pr" class="x">
              ×
            </label>
          </div>
          <h3>
            <a href={r.url}>#{r.number}</a> {r.title}
          </h3>
          <div class="cmeta">
            <span class={`state ${r.state}`}>{r.state}</span> · into <code>{r.baseRef}</code> ·{' '}
            {conv.length} message{conv.length === 1 ? '' : 's'}
          </div>
          <div class="timeline">
            <Card author={r.author} at={r.createdAt} verb="opened" body={r.body} ctx={ctx} first />
            {r.status?.checks.length ? <ChecksCard checks={r.status.checks} /> : null}
            <Conversation items={conv} events={r.timeline ?? []} ctx={ctx} />
          </div>
        </div>
      </aside>
    )
  }
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  return m < 1
    ? 'just now'
    : m < 60
      ? `${m}m ago`
      : m < 48 * 60
        ? `${Math.round(m / 60)}h ago`
        : `${Math.round(m / 1440)}d ago`
}
const BAD = new Set(['failure', 'cancelled', 'timed_out', 'action_required'])
function tally(cs: Check[]) {
  const t = { pass: 0, fail: 0, run: 0, skip: 0 }
  for (const c of cs)
    BAD.has(c.state)
      ? t.fail++
      : c.state === 'pending'
        ? t.run++
        : c.state === 'success'
          ? t.pass++
          : t.skip++
  return t
}

// Checks, merge state and review at a glance, as of the last collect.
function StatusStrip(
  handle: Handle<{
    st: PrStatus
    staleFrom?: string
    ready?: { ready: boolean; why: string }
    inReview?: boolean
    stage?: Stage
    hold?: string | null
  }>,
) {
  return () => {
    const st = handle.props.st
    const t = tally(st.checks)
    const checks = !st.checks.length
      ? { cls: 'mute', icon: '○', text: 'no checks' }
      : t.fail
        ? { cls: 'bad', icon: '✕', text: `${t.fail} check${t.fail > 1 ? 's' : ''} failing` }
        : t.run
          ? { cls: 'warn', icon: '●', text: `${t.run} check${t.run > 1 ? 's' : ''} running` }
          : { cls: 'ok', icon: '✓', text: `checks passed` }
    const merge = st.merged
      ? {
          cls: 'merged',
          icon: '✓',
          text: `merged${st.mergedBy ? ' by ' + st.mergedBy : ''}${st.mergedAt ? ' ' + day(st.mergedAt) : ''}`,
        }
      : st.closed
        ? { cls: 'mute', icon: '✕', text: 'closed' }
        : st.mergeable === false || st.mergeableState === 'dirty'
          ? { cls: 'bad', icon: '✕', text: 'conflicts' }
          : st.mergeableState === 'clean'
            ? { cls: 'ok', icon: '✓', text: 'mergeable' }
            : st.mergeableState === 'behind'
              ? { cls: 'warn', icon: '↓', text: 'behind base' }
              : st.mergeableState === 'blocked'
                ? { cls: 'warn', icon: '○', text: 'blocked' }
                : st.mergeableState === 'unstable'
                  ? { cls: 'warn', icon: '●', text: 'mergeable, checks not green' }
                  : { cls: 'mute', icon: '?', text: 'mergeability unknown' }
    const review =
      st.review === 'approved'
        ? { cls: 'ok', icon: '✓', text: `approved by ${st.approvedBy.join(', ')}` }
        : st.review === 'changes requested'
          ? { cls: 'bad', icon: '✕', text: `changes requested by ${st.changesBy.join(', ')}` }
          : {
              cls: 'mute',
              icon: '○',
              text: st.requestedReviewers.length
                ? `review requested: ${st.requestedReviewers.join(', ')}`
                : 'no review',
            }
    const label = handle.props.inReview
      ? { cls: 'ok', icon: '✓', text: 'in review' }
      : { cls: 'mute', icon: '○', text: 'not in review' }
    const rd = handle.props.ready
    return (
      <div class="status">
        {handle.props.hold ? (
          <span class="stg held">
            <i>⏸</i>held by the merge bot: {handle.props.hold}
          </span>
        ) : handle.props.stage === 'ready' ? (
          <span class="stg ready">
            <i>✓</i>ready: needs approval
          </span>
        ) : handle.props.stage === 'approved' ? (
          <span class="stg approved">
            <i>✓</i>approved, waiting for the merge bot
          </span>
        ) : null}
        {[checks, merge, label, review].map((x) => (
          <span class={`st-${x.cls}`}>
            <i>{x.icon}</i>
            {x.text}
          </span>
        ))}
        {handle.props.staleFrom ? (
          <span
            class="st-warn"
            title="the PR has new commits since the summary was written; re-run npm run report"
          >
            <i>!</i>summary is from {handle.props.staleFrom.slice(0, 7)}
          </span>
        ) : null}
        <span class="st-when" title={st.collectedAt}>
          as of {ago(st.collectedAt)}
        </span>
      </div>
    )
  }
}

function ChecksCard(handle: Handle<{ checks: Check[] }>) {
  return () => {
    const cs = [...handle.props.checks].sort(
      (a, b) => rank(a.state) - rank(b.state) || a.name.localeCompare(b.name),
    )
    const t = tally(cs)
    return (
      <div class="card">
        <div class="card-h">
          <span class="av">✓</span>
          <b>Checks</b>{' '}
          <span>
            {[
              t.fail && `${t.fail} failing`,
              t.run && `${t.run} running`,
              t.pass && `${t.pass} passed`,
              t.skip && `${t.skip} skipped`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <ul class="checks card-b">
          {cs.map((c) => (
            <li
              class={`ck ${BAD.has(c.state) ? 'bad' : c.state === 'pending' ? 'warn' : c.state === 'success' ? 'ok' : 'mute'}`}
            >
              <i>
                {BAD.has(c.state)
                  ? '✕'
                  : c.state === 'pending'
                    ? '●'
                    : c.state === 'success'
                      ? '✓'
                      : '–'}
              </i>
              {c.url ? <a href={c.url}>{c.name}</a> : c.name}
              <span>{c.state.replace('_', ' ')}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
}
const rank = (s: string) => (BAD.has(s) ? 0 : s === 'pending' ? 1 : s === 'success' ? 2 : 3)

// A GitHub account's picture, from github.com/<login>.png.
export function Avatar(handle: Handle<{ login: string; small?: boolean; title?: string }>) {
  return () => {
    const { login, small, title } = handle.props
    const px = small ? 16 : 20
    return (
      <img
        class={`av${small ? ' sm' : ''}`}
        src={`https://github.com/${encodeURIComponent(login)}.png?size=${px * 2}`}
        alt={title ?? login}
        title={title ?? login}
        width={px}
        height={px}
        loading="lazy"
      />
    )
  }
}

// The open PRs down the left edge, to hop between reports; the current one
// carries its ADR contents when it has them.
export function PrRail(
  handle: Handle<{
    reports: Report[]
    issues?: WaitingIssue[]
    current?: Report
    currentIssue?: WaitingIssue
    toc: { id: string; text: string; depth: number }[]
  }>,
) {
  return () => {
    const { current, currentIssue, toc } = handle.props
    const list =
      !current ||
      handle.props.reports.some((x) => x.repo === current.repo && x.number === current.number)
        ? handle.props.reports
        : [current, ...handle.props.reports]
    return (
      <aside class="rail" data-region="rail">
        <div class="rail-top">
          <MineToggle />
          <a
            class="rail-dec"
            href="/decisions"
            title="every issue waiting on a decision or input from you"
          >
            decision round
            <span>
              {
                (handle.props.issues ?? []).filter(
                  (i) => issueNeeds(i).length > 0 && !isAnswered(i) && !issueExternallyBlocked(i),
                ).length
              }
            </span>
          </a>
        </div>
        {groupsOf(list, handle.props.issues ?? [])
          .map((g) => [g, g.entries] as const)
          .map(([g, group]) => (
            <details class={`rgrp g-${g.key}`} open data-k={`grp:rail:${g.key}`}>
              <summary class="rail-h">
                <span>
                  <span class="chev"></span>
                  {g.key === 'snoozed' ? 'Snoozed' : g.title}
                </span>
                <span>{group.length}</span>
              </summary>
              {group.map((e) => {
                if (e.kind === 'issue')
                  return (
                    <IssueRailItem
                      i={e.i}
                      on={
                        !!currentIssue &&
                        currentIssue.repo === e.i.repo &&
                        currentIssue.number === e.i.number
                      }
                    />
                  )
                const x = e.r
                const rd = readiness(x)
                const on = !!current && x.repo === current.repo && x.number === current.number
                return (
                  <>
                    <a
                      class={`rp${on ? ' on' : ''}`}
                      href={prHref(x)}
                      data-key={prKey(x.repo, x.number)}
                    >
                      <span class="rt">{x.title}</span>
                      <span class="rm">
                        <span>
                          {x.repo.endsWith('/discobox') ? '' : x.repo.split('/')[1]}#{x.number}
                        </span>
                        <span class={`state ${state(x)}`}>{state(x)}</span>
                        <StageMark r={x} />
                        <ScoreChip r={x} />
                      </span>
                      <span class="rm">
                        <span>
                          <span class="plus">+{x.additions}</span>{' '}
                          <span class="minus">−{x.deletions}</span>
                        </span>
                        <span>{x.files.length}f</span>
                        <span>{day(x.createdAt)}</span>
                      </span>
                    </a>
                    {on && toc.length > 2 ? (
                      <nav class="toc">
                        {toc.map((t) => (
                          <a href={`#${t.id}`} class={`d${t.depth}`}>
                            {t.text}
                          </a>
                        ))}
                      </nav>
                    ) : null}
                  </>
                )
              })}
            </details>
          ))}
      </aside>
    )
  }
}

const state = (x: Report) =>
  x.status
    ? x.status.merged
      ? 'merged'
      : x.status.closed
        ? 'closed'
        : x.status.draft
          ? 'draft'
          : 'open'
    : x.state

// An issue's needs-decision / needs-input marker.
function NeedsMark(handle: Handle<{ i: WaitingIssue }>) {
  return () => (
    <span class="needs">
      {issueExternallyBlocked(handle.props.i) ? (
        <span class="nd nd-ext">⧗ waiting external</span>
      ) : null}
      {issueNeeds(handle.props.i).map((n) => (
        <span class={`nd nd-${n}`}>{n === 'decision' ? '◆ decision' : '✎ input'}</span>
      ))}
    </span>
  )
}

// The stage of a ready PR, or why it isn't ready, as a compact marker.
function StageMark(handle: Handle<{ r: Report }>) {
  return () => {
    const r = handle.props.r
    if (needsCiApproval(r))
      return (
        <span
          class="nd nd-ci"
          title="labelled needs-ci-approval: a maintainer has to approve the CI run"
        >
          ⚙ needs CI approval
        </span>
      )
    const hold = mergeBotHold(r)
    if (hold && isApproved(r))
      return (
        <span class="nd nd-held" title={`held by the merge bot: ${hold}`}>
          ⏸ held
        </span>
      )
    if (prExternallyBlocked(r))
      return (
        <span class="nd nd-ext" title="labelled status/waiting-external">
          ⧗ waiting external
        </span>
      )
    const st: Stage = stage(r)
    if (st === 'ready')
      return (
        <span class="stg ready" title="ready to merge: needs approval">
          ✓ ready
        </span>
      )
    const rd = readiness(r)
    const not = rd.ready ? null : (
      <span class={/fail|conflict/.test(rd.why) ? 'st-bad' : 'st-mute'}> · {rd.why}</span>
    )
    if (st === 'approved')
      return (
        <span>
          <span
            class="stg approved"
            title={`approved by ${r.status!.approvedBy.join(', ')}; waiting for the merge bot`}
          >
            ✓ approved
          </span>
          {not}
        </span>
      )
    const why = rd.why
    return <span class={/fail|conflict/.test(why) ? 'st-bad' : 'st-mute'}>{why}</span>
  }
}

const band = (n: number) => (n >= 80 ? 'hi' : n >= 50 ? 'mid' : 'lo')

// The merge score as a small number for the lists.
function ScoreChip(handle: Handle<{ r: Report }>) {
  return () => {
    const ms = mergeScoreOf(handle.props.r)
    if (!ms) return null
    const stale = ms.sha !== handle.props.r.headSha
    return (
      <span
        class={`score ${band(ms.score)}${stale ? ' stale' : ''}`}
        title={`merge score ${ms.score}/100 · ${ms.verdict}${ms.concern ? ` (concern: ${ms.concern})` : ''}${stale ? ` · scored at ${ms.sha.slice(0, 7)}, older than the head` : ''}`}
      >
        {ms.score}
      </span>
    )
  }
}

// The merge-score box's assessment, whole, at the top of the report.
function MergeScoreBox(handle: Handle<{ r: Report }>) {
  return () => {
    const r = handle.props.r
    const ms = mergeScoreOf(r)
    if (!ms) return null
    const stale = ms.sha !== r.headSha
    // "Look at: `path:line`" pointers go to that file in the full diff.
    const paths = new Set(r.files.map((f) => f.path))
    const html = renderMarkdown(ms.body, { repo: r.repo, sha: r.headSha }).replace(
      /<code>([^<:]+?):(\d+)<\/code>/g,
      (m, p, line) =>
        paths.has(p)
          ? `<a href="${prHref(r)}/diff#${fileAnchor(p)}"><code>${p}:${line}</code></a>`
          : m,
    )
    return (
      <section class={`mscore ${band(ms.score)}${stale ? ' stale' : ''}`}>
        <div class="ms-h">
          <span class="ms-n">
            {ms.score}
            <small>/100</small>
          </span>
          <span class="ms-v">
            <b>{ms.verdict}</b>
            {ms.concern ? <span> · concern: {ms.concern}</span> : null}
          </span>
          <span class="ms-meta">
            merge score · {day(ms.at)} · at <code>{ms.sha.slice(0, 7)}</code>
            {stale ? <em> · older than the head ({r.headSha.slice(0, 7)})</em> : null}
          </span>
        </div>
        <div class="md cmd ms-b" innerHTML={unsafeHTML(html)} />
      </section>
    )
  }
}

// What the PR review suggests the owner look at, from its Merge score
// comment (worker-skills/pr-review §7): the guide's questions with their
// files, the files its draft findings are on, and the files it says need no
// review. Each file goes to its place in the full diff.
function SuggestedReview(handle: Handle<{ r: Report }>) {
  return () => {
    const r = handle.props.r
    const ms = mergeScoreOf(r)
    if (!ms) return null
    const g = reviewGuideOf(
      ms,
      r.files.map((f) => f.path),
    )
    if (!g) return null
    const stale = ms.sha !== r.headSha
    const link = (p: string) => (
      <a href={`${prHref(r)}/diff#${fileAnchor(p)}`}>
        <code>{p}</code>
      </a>
    )
    const md = (t: string) => renderMarkdown(t, { repo: r.repo, sha: r.headSha })
    const look = suggestedFiles(g)
    return (
      <section class={`sugg${stale ? ' stale' : ''}`}>
        <h3>
          Suggested for your review
          <span class="sg-meta">
            {look.length} of {r.files.length} files
            {stale ? <em> · from an older head ({ms.sha.slice(0, 7)})</em> : null}
          </span>
        </h3>
        {g.guide.length ? (
          <ol class="sg-guide">
            {g.guide.map((e) => (
              <li>
                {e.paths.length ? <div class="sg-files">{e.paths.map(link)}</div> : null}
                <div class="md cmd" innerHTML={unsafeHTML(md(e.text))} />
              </li>
            ))}
          </ol>
        ) : (
          <p class="sg-none">Nothing needs your judgement beyond the findings below.</p>
        )}
        {g.findings.length ? (
          <details class="sg-find">
            <summary>
              {g.findings.length} draft finding{g.findings.length === 1 ? '' : 's'} (required
              changes)
            </summary>
            {g.findings.map((f) => (
              <div class="sg-f">
                <b>{f.id}</b> {f.paths.map(link)}
                <div class="md cmd" innerHTML={unsafeHTML(md(f.text))} />
              </div>
            ))}
          </details>
        ) : null}
        {g.skip.length ? (
          <details class="sg-skip">
            <summary>{g.skip.length} files the review says need no look</summary>
            <div class="sg-files">{g.skip.map(link)}</div>
          </details>
        ) : null}
      </section>
    )
  }
}

// One timeline event as a compact row between the cards, the way GitHub
// shows them.
export function Event(handle: Handle<{ ev: TimelineEvent; repo: string }>) {
  return () => {
    const { ev, repo } = handle.props
    const sha = (x?: string | null) =>
      x ? (
        <a class="sha" href={`https://github.com/${repo}/commit/${x}`}>
          {x.slice(0, 7)}
        </a>
      ) : (
        <code>?</code>
      )
    const lbl = (
      <span class="lbl" style={ev.color ? `--lc:#${ev.color}` : undefined}>
        {ev.label}
      </span>
    )
    const [icon, body]: [string, RemixNode] = (() => {
      switch (ev.kind) {
        case 'PullRequestCommit':
          return [
            '●',
            <>
              {sha(ev.sha)} <span class="msg">{ev.message}</span>
            </>,
          ]
        case 'HeadRefForcePushedEvent':
          return [
            '⟳',
            <>
              force-pushed {sha(ev.before)} → {sha(ev.after)}
            </>,
          ]
        case 'BaseRefForcePushedEvent':
          return ['⟳', <>force-pushed the base branch</>]
        case 'LabeledEvent':
          return ['+', <>added {lbl}</>]
        case 'UnlabeledEvent':
          return ['−', <>removed {lbl}</>]
        case 'ReadyForReviewEvent':
          return ['◉', <>marked ready for review</>]
        case 'ConvertToDraftEvent':
          return ['◌', <>converted to draft</>]
        case 'ReviewRequestedEvent':
          return ['?', <>requested a review{ev.reviewer ? ` from ${ev.reviewer}` : ''}</>]
        case 'RenamedTitleEvent':
          return [
            '✎',
            <>
              renamed from <s>{ev.from}</s>
            </>,
          ]
        case 'AddedToMergeQueueEvent':
          return ['⇢', <>added to the merge queue</>]
        case 'RemovedFromMergeQueueEvent':
          return [
            '⇠',
            <>
              removed from the merge queue
              {ev.reason ? ` (${ev.reason.toLowerCase().replace(/_/g, ' ')})` : ''}
            </>,
          ]
        case 'AutoMergeEnabledEvent':
          return ['⇢', <>enabled auto-merge</>]
        case 'MergedEvent':
          return ['✓', <>merged {ev.sha ? sha(ev.sha) : null}</>]
        case 'ClosedEvent':
          return ['✕', <>closed</>]
        case 'ReopenedEvent':
          return ['↺', <>reopened</>]
        case 'HeadRefDeletedEvent':
          return ['−', <>deleted the branch</>]
        case 'CrossReferencedEvent':
          return [
            '↗',
            <>
              mentioned this in{' '}
              {(ev as any).ref ? (
                <a href={(ev as any).ref.url}>
                  {(ev as any).ref.kind === 'PullRequest' ? 'PR' : 'issue'} #
                  {(ev as any).ref.number}
                </a>
              ) : (
                'another item'
              )}
            </>,
          ]
        default:
          return ['·', <>{ev.kind}</>]
      }
    })()
    return (
      <div class={`tev k-${ev.kind}`}>
        <span class="ti">{icon}</span>
        <span class="tb">
          {ev.actor ? <b>{ev.actor}</b> : null} {body}
        </span>
        <span class="when">{day(ev.at)}</span>
      </div>
    )
  }
}

function IssueRow(handle: Handle<{ i: WaitingIssue }>) {
  return () => {
    const i = handle.props.i
    return (
      <tr class="irow" data-key={issueKey(i.repo, i.number)}>
        <td class="n">
          <a href={issueHref(i)}>
            {i.repo.endsWith('/discobox') ? '' : i.repo.split('/')[1]}#{i.number}
          </a>
        </td>
        <td class="t">
          <a href={issueHref(i)}>{i.title}</a>
        </td>
        <td>
          <span class="state issue">issue</span>
        </td>
        <td class="ck">
          <NeedsMark i={i} />
        </td>
        <td class="ms"></td>
        <td class="d">{i.comments.length}c</td>
        <td class="d"></td>
        <td class="d">{day(i.updatedAt)}</td>
      </tr>
    )
  }
}

function IssueRailItem(handle: Handle<{ i: WaitingIssue; on: boolean }>) {
  return () => {
    const i = handle.props.i
    return (
      <a
        class={`rp${handle.props.on ? ' on' : ''}`}
        href={issueHref(i)}
        data-key={issueKey(i.repo, i.number)}
      >
        <span class="rt">{i.title}</span>
        <span class="rm">
          <span>
            {i.repo.endsWith('/discobox') ? '' : i.repo.split('/')[1]}#{i.number}
          </span>
          <span class="state issue">issue</span>
          <NeedsMark i={i} />
        </span>
        <span class="rm">
          <span>{i.comments.length} comments</span>
          <span>{day(i.updatedAt)}</span>
        </span>
      </a>
    )
  }
}

// "mine only": show just what's assigned to the viewer (driven by MINE_JS).
function MineToggle() {
  return () => (
    <span class="mine">
      <button
        type="button"
        class="mine-btn"
        data-mine-toggle
        aria-pressed="false"
        title="show only the PRs and issues assigned to you"
      >
        mine only
      </button>
      <span class="mine-who"></span>
    </span>
  )
}
