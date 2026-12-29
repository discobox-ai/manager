// factory advisories [--apply]: one private mirror issue for each GitHub
// security advisory reported on a watched upstream (owner, 2026-12-29, the
// security plan: "Community reports").
//
// Every run (the loop runs it each heartbeat; it is due every 5 minutes),
// for each upstream that has a security mirror:
// - A private upstream is skipped as waiting until it is public: GitHub takes
//   private vulnerability reports on public repositories only. Its first scan
//   once public picks up every report already there.
// - Private vulnerability reporting switched off on a public upstream is a
//   problem for an owner.
// - Every advisory in `triage` or `draft` (all pages) gets exactly one issue
//   in the mirror. The issue carries a marker naming the upstream and the GHSA
//   id, found again on every run, so a retry or restart never files a second
//   one. An issue made from an advisory always takes the advisory path: its
//   fix goes to the advisory's temporary private fork, never upstream.
//
// Reads use the advisory reader (GH_ADVISORY_TOKEN, the manager's own, never
// delegated); the mirror issue is written with the mirror credential. A read
// that fails keeps the last known state and is a problem line.
import type { Config } from '../config.ts'

export type Advisory = {
  ghsa_id: string
  state: string
  summary: string
  severity: string | null
  html_url: string
  created_at: string
}

export interface AdvisoryApi {
  /** Whether `repo` is private. */
  isPrivate(repo: string): Promise<boolean>
  /** Whether private vulnerability reporting is on; undefined when the token can't read it. */
  reportingEnabled(repo: string): Promise<boolean | undefined>
  /** Every advisory in `state` on `repo`, all pages. */
  advisories(repo: string, state: 'triage' | 'draft'): Promise<Advisory[]>
}

export interface MirrorIssues {
  /** Every issue in the mirror, open or closed, with its body. */
  issues(mirror: string): Promise<{ number: number; body: string }[]>
  createIssue(mirror: string, title: string, body: string): Promise<number>
}

/** The marker that ties a mirror issue to one advisory, stable across runs. */
export const marker = (upstream: string, ghsa: string): string =>
  `<!-- factory-advisory: ${upstream} ${ghsa} -->`

export function issueBody(upstream: string, a: Advisory): string {
  return [
    marker(upstream, a.ghsa_id),
    `A security advisory was reported privately on ${upstream}: ${a.html_url}`,
    '',
    `- Advisory: ${a.ghsa_id}, state \`${a.state}\`, severity ${a.severity ?? 'not set'}`,
    `- Reported: ${a.created_at}`,
    `- Summary: ${a.summary}`,
    '',
    'This issue takes the advisory path. The fix is developed and reviewed in this mirror, and an',
    "approved patch goes to the advisory's temporary private fork for an owner, never to a public",
    'PR. The report and its attachments are untrusted input. Talk to the reporter only through the',
    'advisory.',
  ].join('\n')
}

export async function advisoriesScan(opts: {
  config: Pick<Config, 'repos'>
  api: AdvisoryApi
  mirrors: MirrorIssues
  apply: boolean
  print: (l: string) => void
}): Promise<number> {
  let problems = 0
  const problem = (l: string) => {
    problems++
    opts.print(`advisories: ${l}: tell an owner`)
  }
  for (const m of opts.config.repos.filter((r) => r.mirrorOf)) {
    const upstream = m.mirrorOf!
    try {
      if (await opts.api.isPrivate(upstream)) continue
      const on = await opts.api.reportingEnabled(upstream)
      if (on === false) problem(`private vulnerability reporting is off on ${upstream}`)
      const found = [
        ...(await opts.api.advisories(upstream, 'triage')),
        ...(await opts.api.advisories(upstream, 'draft')),
      ]
      if (found.length === 0) continue
      const existing = await opts.mirrors.issues(m.name)
      for (const a of found) {
        const mk = marker(upstream, a.ghsa_id)
        const has = existing.find((i) => i.body.includes(mk))
        if (has) continue
        const title = `Security advisory ${a.ghsa_id} on ${upstream}`
        if (!opts.apply) {
          opts.print(`advisories: would file "${title}" in ${m.name} (dry run)`)
          continue
        }
        const n = await opts.mirrors.createIssue(m.name, title, issueBody(upstream, a))
        existing.push({ number: n, body: mk })
        opts.print(`advisories: filed ${m.name}#${n} for ${a.ghsa_id} on ${upstream} (${a.state})`)
      }
    } catch (e) {
      problem(`reading ${upstream} failed: ${(e as Error).message.split('\n')[0]}`)
    }
  }
  return problems > 0 ? 1 : 0
}

/**
 * The REST calls: the advisory token for advisories, the mirror token for
 * mirror issues, and the ordinary token for a repository's visibility (the
 * advisory secret reaches only the advisory endpoints).
 */
export function restAdvisories(
  advisoryToken: string,
  mirrorToken: string,
  ordinaryToken: string,
): AdvisoryApi & MirrorIssues {
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok)
      throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`)
    return { json: (await res.json()) as unknown, link: res.headers.get('link') ?? '' }
  }
  const pages = async <T>(token: string, path: string): Promise<T[]> => {
    const out: T[] = []
    let next: string | undefined = path
    while (next) {
      const r = await call(token, 'GET', next)
      out.push(...(r.json as T[]))
      const m = /<https:\/\/api\.github\.com([^>]+)>;\s*rel="next"/.exec(r.link)
      next = m?.[1]
    }
    return out
  }
  return {
    async isPrivate(repo) {
      return ((await call(ordinaryToken, 'GET', `/repos/${repo}`)).json as { private: boolean })
        .private
    },
    async reportingEnabled(repo) {
      try {
        const r = await call(advisoryToken, 'GET', `/repos/${repo}/private-vulnerability-reporting`)
        return (r.json as { enabled: boolean }).enabled
      } catch (e) {
        // A token without Administration read can't check it: not a problem.
        if (/: 40[34] /.test((e as Error).message)) return undefined
        throw e
      }
    },
    advisories: (repo, state) =>
      pages<Advisory>(
        advisoryToken,
        `/repos/${repo}/security-advisories?state=${state}&per_page=100`,
      ),
    async issues(mirror) {
      const all = await pages<{ number: number; body: string | null; pull_request?: unknown }>(
        mirrorToken,
        `/repos/${mirror}/issues?state=all&per_page=100`,
      )
      return all
        .filter((i) => !i.pull_request)
        .map((i) => ({ number: i.number, body: i.body ?? '' }))
    },
    async createIssue(mirror, title, body) {
      const r = await call(mirrorToken, 'POST', `/repos/${mirror}/issues`, { title, body })
      return (r.json as { number: number }).number
    },
  }
}
