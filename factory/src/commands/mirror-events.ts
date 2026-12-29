// factory mirror-events: a line for each security mirror issue or PR that
// changed since the last run (owner, 2026-12-29, the security plan).
//
// The loop's github-repo monitors read with the ordinary credential, which
// has no route to the mirrors, so the `security` command monitor runs this
// with the mirror credential instead (watch, the security monitor). Each
// line names the item and its state, never its title or text: read the item
// itself. The first run only records the time, so nothing old floods in.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Config } from '../config.ts'

export type MirrorItem = {
  number: number
  state: string
  updated_at: string
  pull_request?: unknown
  user?: { login?: string } | null
}

export interface MirrorItemsReader {
  /** Issues and PRs in `repo` updated at or after `since`, oldest first, all pages. */
  updatedSince(repo: string, since: string): Promise<MirrorItem[]>
}

export type EventsState = Record<string, string>

export async function mirrorEvents(opts: {
  config: Pick<Config, 'repos'>
  gh: MirrorItemsReader
  state: { read(): EventsState; write(s: EventsState): void }
  now: Date
  print: (l: string) => void
}): Promise<number> {
  const s = opts.state.read()
  let failed = 0
  for (const m of opts.config.repos.filter((r) => r.mirrorOf)) {
    const since = s[m.name]
    if (!since) {
      s[m.name] = opts.now.toISOString()
      continue
    }
    try {
      const items = await opts.gh.updatedSince(m.name, since)
      let newest = since
      for (const i of items) {
        // GitHub's `since` is inclusive: the item that set the mark comes back.
        if (i.updated_at <= since) continue
        const kind = i.pull_request ? 'pr' : 'issue'
        opts.print(
          `mirror-event: ${m.name}#${i.number} ${kind} ${i.state}, updated ${i.updated_at}${i.user?.login ? `, opened by ${i.user.login}` : ''}`,
        )
        if (i.updated_at > newest) newest = i.updated_at
      }
      s[m.name] = newest
    } catch (e) {
      failed++
      opts.print(`mirror-event: reading ${m.name} failed: ${(e as Error).message.split('\n')[0]}`)
    }
  }
  opts.state.write(s)
  return failed > 0 ? 1 : 0
}

export class EventsStateFile {
  private path: string
  constructor(path: string) {
    this.path = path
  }
  read(): EventsState {
    if (!existsSync(this.path)) return {}
    try {
      return JSON.parse(readFileSync(this.path, 'utf8')) as EventsState
    } catch {
      return {}
    }
  }
  write(s: EventsState): void {
    writeFileSync(this.path, JSON.stringify(s, null, 2) + '\n')
  }
}

export function restMirrorItems(token: string): MirrorItemsReader {
  return {
    async updatedSince(repo, since) {
      const out: MirrorItem[] = []
      let next: string | undefined =
        `/repos/${repo}/issues?state=all&sort=updated&direction=asc&per_page=100&since=${encodeURIComponent(since)}`
      while (next) {
        const res = await fetch(`https://api.github.com${next}`, {
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2022-11-28',
          },
          signal: AbortSignal.timeout(60_000),
        })
        if (!res.ok)
          throw new Error(`GET ${next}: ${res.status} ${(await res.text()).slice(0, 200)}`)
        out.push(...((await res.json()) as MirrorItem[]))
        const m = /<https:\/\/api\.github\.com([^>]+)>;\s*rel="next"/.exec(
          res.headers.get('link') ?? '',
        )
        next = m?.[1]
      }
      return out
    },
  }
}
