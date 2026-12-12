import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import { renderToString } from 'remix/component/server'
import { createController } from 'remix/router'

import { GITHUB_CLIENT_ID, REPOS } from '../config.ts'
import {
  boardError,
  boardRefreshing,
  computeBoard,
  loadBoard,
  refreshBoard,
} from '../statusboard.ts'
import { StatusBoardPage } from './statusboard-page.tsx'
import {
  issueExternallyBlocked,
  issueKey,
  issueNeeds,
  issueVersion,
  listIssues,
  listVersion,
  liveReports,
  loadIssue,
  loadReport,
  recordApproval,
  repoOf,
  reportVersion,
} from '../data.ts'
import { setReviewed } from '../reviewed.ts'
import { setIssueSnoozed, setSnoozed } from '../snooze.ts'
import { routes } from '../routes.ts'
import {
  analyse,
  analyseIssue,
  analysisError,
  assignedTo,
  bus,
  changesSince,
  kindOf,
  collect,
  isBusy,
  isIssueBusy,
  issueAnalysisError,
  refreshIssues,
} from '../sync.ts'
import { DiffPage } from './diff-page.tsx'
import { fileDiff } from '../filediff.ts'
import { DecisionCard, DecisionsPage, InputCard, IssuePage } from './issue-page.tsx'
import { Chunks } from './rows.tsx'
import { IndexPage, ReportPage } from './report-page.tsx'

const STALE_MS = 5 * 60_000 // shared REST allowance

// A bare number in a short link means the first repository in manager.yaml.
const firstRepo = REPOS[0]!.split('/')[1]

async function relay(url: string, body: Record<string, string>) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return new Response(await res.text(), {
    status: res.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

// Mermaid's browser build, from the pinned dependency (package.json), read
// once. Never a CDN: it runs on the page that holds the owner's token.
let mermaidJs: Buffer | null = null
const mermaid = () =>
  (mermaidJs ??= readFileSync(
    createRequire(import.meta.url).resolve('mermaid/dist/mermaid.min.js'),
  ))

export default createController(routes, {
  actions: {
    mermaid() {
      return new Response(new Uint8Array(mermaid()), {
        headers: {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'public, max-age=86400',
        },
      })
    },
    home(context) {
      refreshIssues()
      return context.render(<IndexPage reports={liveReports()} issues={listIssues()} />)
    },
    prShort(context) {
      return Response.redirect(
        new URL(`/pr/${firstRepo}/${context.params.number}`, context.url),
        302,
      )
    },
    issueShort(context) {
      return Response.redirect(
        new URL(`/issue/${firstRepo}/${context.params.number}`, context.url),
        302,
      )
    },
    async report(context) {
      const repo = repoOf(context.params.repo)
      const n = Number(context.params.number)
      const report = repo ? loadReport(repo, n) : null
      if (!report) {
        if (!repo || !Number.isInteger(n))
          return new Response('No such repository or number.', { status: 404 })
        // The number may be an issue: go where GitHub would.
        const kind = await kindOf(repo, n)
        if (kind === 'issue')
          return Response.redirect(new URL(`/issue/${context.params.repo}/${n}`, context.url), 302)
        if (kind === null) return new Response(`${repo} has no PR or issue #${n}.`, { status: 404 })
        collect(repo, n, 'first view')
        return new Response('Collecting this PR; reload in a few seconds.', {
          status: 404,
          headers: { refresh: '5' },
        })
      }
      // Viewing is what spends AI: only now is the analysis brought up to date.
      analyse(report)
      if (report.status && Date.now() - new Date(report.status.collectedAt).getTime() > STALE_MS)
        collect(report.repo, n, 'viewed')
      const open = (context.url.searchParams.get('open') ?? '').split(',')
      return context.render(
        <ReportPage
          report={report}
          open={open}
          others={liveReports()}
          issues={listIssues()}
          analysing={isBusy(report)}
          failed={analysisError(report)}
        />,
      )
    },
    diff(context) {
      const repo = repoOf(context.params.repo)
      const report = repo ? loadReport(repo, Number(context.params.number)) : null
      if (!report) return new Response('No report for that PR', { status: 404 })
      return context.render(<DiffPage report={report} />)
    },
    // GitHub device flow, relayed: github.com's device endpoints refuse
    // browser JavaScript (no CORS), so the server forwards the two calls and
    // hands GitHub's answer straight back. Nothing is logged or kept here; the
    // token lives only in the browser, which calls api.github.com itself.
    async authDevice() {
      if (!GITHUB_CLIENT_ID) return Response.json({ error: 'no_client_id' }, { status: 503 })
      return relay('https://github.com/login/device/code', {
        client_id: GITHUB_CLIENT_ID,
        scope: 'repo',
      })
    },
    async authToken(context) {
      if (!GITHUB_CLIENT_ID) return Response.json({ error: 'no_client_id' }, { status: 503 })
      const { device_code } = await context.request.json()
      return relay('https://github.com/login/oauth/access_token', {
        client_id: GITHUB_CLIENT_ID,
        device_code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      })
    },
    // The page approved this PR on GitHub: record it now (every open page
    // updates) and re-collect straight away to confirm from GitHub's data.
    async approved(context) {
      const repo = repoOf(context.params.repo)
      const n = Number(context.params.number)
      if (!repo) return new Response('unknown repository', { status: 404 })
      const { login } = await context.request.json().catch(() => ({ login: '' }))
      if (typeof login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(login))
        return new Response('bad login', { status: 400 })
      recordApproval(repo, n, login)
      bus.emit('change', `${repo}#${n}`)
      collect(repo, n, 'approved here', true)
      return new Response(null, { status: 204 })
    },
    // One file's highlighted diff, as an HTML fragment for the drill.
    async file(context) {
      const repo = repoOf(context.params.repo)
      const r = repo ? loadReport(repo, Number(context.params.number)) : null
      const f = r?.files.find((x) => x.path === context.url.searchParams.get('path'))
      if (!f) return new Response('no such file', { status: 404 })
      if (f.baseContent == null && f.headContent == null)
        return new Response('<div class="none">binary or too large to show</div>', {
          headers: { 'content-type': 'text/html' },
        })
      const html = await renderToString(
        <Chunks
          chunks={fileDiff(f.path, f.baseContent ?? null, f.headContent ?? null)}
          path={f.path}
        />,
      )
      return new Response(html, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      })
    },
    // An issue waiting on the owner: its thread, and an AI summary written
    // the first time it's opened (or after it changes).
    async issue(context) {
      const repo = repoOf(context.params.repo)
      const n = Number(context.params.number)
      const issue = repo ? loadIssue(repo, n) : null
      refreshIssues()
      if (!issue) {
        if (!repo || !Number.isInteger(n))
          return new Response('No such repository or number.', { status: 404 })
        // A PR number goes to its report; an issue we don't track (not waiting
        // on a decision or input) goes to GitHub.
        const kind = await kindOf(repo, n)
        if (kind === 'pr')
          return Response.redirect(new URL(`/pr/${context.params.repo}/${n}`, context.url), 302)
        if (kind === 'issue')
          return Response.redirect(`https://github.com/${repo}/issues/${n}`, 302)
        return new Response(`${repo} has no PR or issue #${n}.`, { status: 404 })
      }
      analyseIssue(issue)
      return context.render(
        <IssuePage
          issue={issue}
          reports={liveReports()}
          issues={listIssues()}
          analysing={isIssueBusy(issue)}
          failed={issueAnalysisError(issue)}
        />,
      )
    },
    // Every open issue and PR by status and stage (app/statusboard.ts).
    pipeline(context) {
      refreshBoard()
      const data = loadBoard()
      return context.render(
        <StatusBoardPage
          b={data ? computeBoard(data) : null}
          refreshing={boardRefreshing()}
          error={boardError()}
        />,
      )
    },
    // Every issue waiting on a decision, as answerable cards.
    decisions(context) {
      refreshIssues()
      const issues = listIssues()
      const waiting = issues.filter(
        (i) =>
          (issueNeeds(i).includes('decision') || issueNeeds(i).includes('input')) &&
          !issueExternallyBlocked(i),
      )
      // No AI here: each card asks for its options when it comes into view.
      return context.render(<DecisionsPage issues={waiting} />)
    },
    // A card with a missing or stale analysis came into view.
    issueAnalyse(context) {
      const repo = repoOf(context.params.repo)
      const i = repo ? loadIssue(repo, Number(context.params.number)) : null
      if (!i) return new Response('no such issue', { status: 404 })
      analyseIssue(i)
      return new Response(null, { status: 204 })
    },
    // One decision card, as an HTML fragment, to swap in on its own.
    async issueCard(context) {
      const repo = repoOf(context.params.repo)
      const i = repo ? loadIssue(repo, Number(context.params.number)) : null
      if (!i) return new Response('', { status: 404 })
      const showTitle = context.url.searchParams.get('title') === '1'
      return new Response(
        await renderToString(
          issueNeeds(i).includes('decision') ? (
            <DecisionCard issue={i} showTitle={showTitle} />
          ) : (
            <InputCard issue={i} showTitle={showTitle} />
          ),
        ),
        { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
      )
    },
    // A decision was just posted on an issue: fetch the waiting issues now.
    issuesRefresh() {
      refreshIssues(true, true)
      return new Response(null, { status: 204 })
    },
    async issueSnooze(context) {
      const repo = repoOf(context.params.repo)
      const i = repo ? loadIssue(repo, Number(context.params.number)) : null
      if (!i) return new Response('no such issue', { status: 404 })
      const { on } = await context.request.json().catch(() => ({ on: true }))
      setIssueSnoozed(i, on !== false)
      bus.emit('change', issueKey(i.repo, i.number))
      bus.emit('change', 'issues')
      return new Response(null, { status: 204 })
    },
    // Snooze or unsnooze a PR (no GitHub involved: it's the viewer's own list).
    async snooze(context) {
      const repo = repoOf(context.params.repo)
      const r = repo ? loadReport(repo, Number(context.params.number)) : null
      if (!r) return new Response('no such PR', { status: 404 })
      const { on } = await context.request.json().catch(() => ({ on: true }))
      setSnoozed(r, on !== false)
      bus.emit('change', `${r.repo}#${r.number}`)
      return new Response(null, { status: 204 })
    },
    // The page found GitHub ahead of it (a push it hasn't seen): collect now.
    refresh(context) {
      const repo = repoOf(context.params.repo)
      if (!repo) return new Response('unknown repository', { status: 404 })
      collect(repo, Number(context.params.number), 'page found a newer head', true)
      return new Response(null, { status: 204 })
    },
    // A reviewed mark set or cleared on a hunk or file (keyed by its content).
    async reviewed(context) {
      const { key, on } = await context.request.json().catch(() => ({}))
      if (typeof key !== 'string' || typeof on !== 'boolean' || !setReviewed(key, on))
        return new Response('bad mark', { status: 400 })
      return new Response(null, { status: 204 })
    },
    // The open PRs and issues assigned to a GitHub login, as page keys.
    async mine(context) {
      const login = context.url.searchParams.get('login') ?? ''
      if (!/^[A-Za-z0-9-]{1,39}$/.test(login))
        return Response.json({ error: 'bad login' }, { status: 400 })
      try {
        return Response.json(
          { login, keys: await assignedTo(login) },
          { headers: { 'cache-control': 'no-store' } },
        )
      } catch (e) {
        return Response.json(
          { error: String((e as Error).message).split('\n')[0] },
          { status: 502 },
        )
      }
    },
    // What changed since a page last asked (it polls every few seconds).
    changes(context) {
      return Response.json(changesSince(Number(context.url.searchParams.get('since') ?? 0)), {
        headers: { 'cache-control': 'no-store' },
      })
    },
    // The current fingerprint of a page's data: "*" for the list, or a PR key.
    version(context) {
      const key = context.url.searchParams.get('key') ?? '*'
      if (key === '*')
        return Response.json(
          { v: listVersion(liveReports(), listIssues()) },
          { headers: { 'cache-control': 'no-store' } },
        )
      const im = key.match(/^(.+)#i(\d+)$/)
      if (im) {
        const i = loadIssue(im[1], Number(im[2]))
        return Response.json(
          { v: i ? issueVersion(i) : null },
          { headers: { 'cache-control': 'no-store' } },
        )
      }
      const m = key.match(/^(.+)#(\d+)$/)
      const r = m ? loadReport(m[1], Number(m[2])) : null
      return Response.json(
        { v: r ? reportVersion(r) : null },
        { headers: { 'cache-control': 'no-store' } },
      )
    },
  },
})
