// factory mirror-sync [--apply] [--force-due]: keep each security mirror's
// default branch equal to its upstream's (owner, 2026-12-29, the security
// plan: "Mirror sync", "never force-push").
//
// A mirror's default branch moves only by fast-forward to the upstream's
// commit. Its work branches are never touched. For each mirror:
// - equal: in sync.
// - the mirror is behind (its commit is an ancestor of the upstream's): with
//   --apply, push the upstream commit to the mirror without force.
// - the mirror is ahead, the histories diverged, or a read or push fails:
//   nothing is written, and an owner is told (the loop passes the line to
//   manager-slack). Work on that mirror pauses until it's in sync.
//
// It is due at 00:00, 06:00, 12:00 and 18:00 UTC and catches up after
// downtime: it runs when the last successful sync is older than the latest of
// those times. --force-due runs it now (before a worker starts on a mirror,
// or before a fix moves upstream). The commits it matched are recorded in the
// state directory's mirror-sync.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from '../config.ts'

/** The git calls the sync needs, in a bare cache repository per mirror. */
export interface MirrorGit {
  /** Fetch `branch` of `repo` into the cache and return its commit. */
  fetch(cache: string, repo: string, branch: string): Promise<string>
  /** Whether `a` is an ancestor of `b` (both already fetched). */
  isAncestor(cache: string, a: string, b: string): Promise<boolean>
  /** Push `sha` to `branch` of `repo`, never forcing. */
  push(cache: string, repo: string, sha: string, branch: string): Promise<void>
  /** The workflow files under .github/workflows at `sha` (already fetched). */
  workflows(cache: string, sha: string): Promise<string[]>
}

export type MirrorState = {
  /** When every mirror last synced without a problem. */
  lastOk?: string
  mirrors: Record<string, { upstream: string; sha: string; at: string; problem?: string }>
  /**
   * Each mirror's workflow files as last seen. A file that wasn't there
   * before arrives enabled on GitHub, and may publish: it's reported once for
   * an owner to disable it on the mirror (owner, 2026-12-29: only ci.yml
   * runs on a mirror).
   */
  workflows?: Record<string, string[]>
}

/** The latest scheduled sync time at or before `now`: 00, 06, 12 or 18 UTC. */
export function lastSlot(now: Date): Date {
  const d = new Date(now)
  d.setUTCMinutes(0, 0, 0)
  d.setUTCHours(Math.floor(d.getUTCHours() / 6) * 6)
  return d
}

export const isDue = (s: MirrorState, now: Date): boolean =>
  !s.lastOk || new Date(s.lastOk).getTime() < lastSlot(now).getTime()

export class MirrorStateFile {
  private path: string
  constructor(path: string) {
    this.path = path
  }
  read(): MirrorState {
    if (!existsSync(this.path)) return { mirrors: {} }
    try {
      return JSON.parse(readFileSync(this.path, 'utf8')) as MirrorState
    } catch {
      return { mirrors: {} }
    }
  }
  write(s: MirrorState): void {
    writeFileSync(this.path, JSON.stringify(s, null, 2) + '\n')
  }
}

export async function mirrorSync(opts: {
  config: Pick<Config, 'repos'>
  git: MirrorGit
  state: { read(): MirrorState; write(s: MirrorState): void }
  cacheDir: string
  apply: boolean
  forceDue: boolean
  now: Date
  print: (l: string) => void
}): Promise<number> {
  const mirrors = opts.config.repos.filter((r) => r.mirrorOf)
  if (mirrors.length === 0) return 0
  const state = opts.state.read()
  if (!opts.forceDue && !isDue(state, opts.now)) return 0
  let problems = 0
  const at = opts.now.toISOString()
  for (const m of mirrors) {
    const upstream = m.mirrorOf!
    const branch = m.defaultBranch
    const cache = join(opts.cacheDir, `${m.name.replace('/', '__')}.git`)
    const problem = (why: string) => {
      problems++
      state.mirrors[m.name] = {
        ...(state.mirrors[m.name] ?? { sha: '' }),
        upstream,
        at,
        problem: why,
      }
      opts.print(
        `mirror-sync: ${m.name} ${why}: work on it pauses; tell an owner (never force-push to fix it)`,
      )
    }
    const newWorkflows = async (sha: string) => {
      const now = await opts.git.workflows(cache, sha)
      const before = state.workflows?.[m.name]
      if (before)
        for (const f of now.filter((x) => !before.includes(x)))
          opts.print(
            `mirror-sync: ${m.name} has a new workflow ${f}, enabled by default: an owner disables it on the mirror unless it's CI`,
          )
      if (opts.apply) (state.workflows ??= {})[m.name] = now
    }
    try {
      const up = await opts.git.fetch(cache, upstream, branch)
      const mine = await opts.git.fetch(cache, m.name, branch)
      if (up === mine) {
        state.mirrors[m.name] = { upstream, sha: up, at }
        await newWorkflows(up)
        continue
      }
      if (await opts.git.isAncestor(cache, mine, up)) {
        if (!opts.apply) {
          opts.print(
            `mirror-sync: would fast-forward ${m.name} ${branch} ${short(mine)}..${short(up)} (dry run)`,
          )
          continue
        }
        await opts.git.push(cache, m.name, up, branch)
        state.mirrors[m.name] = { upstream, sha: up, at }
        await newWorkflows(up)
        opts.print(
          `mirror-sync: fast-forwarded ${m.name} ${branch} ${short(mine)}..${short(up)} to match ${upstream}`,
        )
        continue
      }
      if (await opts.git.isAncestor(cache, up, mine))
        problem(`is ahead of ${upstream} (${short(mine)} has commits ${short(up)} lacks)`)
      else problem(`has diverged from ${upstream} (${short(mine)} vs ${short(up)})`)
    } catch (e) {
      problem(`failed to sync: ${(e as Error).message.split('\n')[0]}`)
    }
  }
  if (opts.apply) {
    if (problems === 0) state.lastOk = at
    opts.state.write(state)
  }
  return problems > 0 ? 1 : 0
}

const short = (sha: string) => sha.slice(0, 7)

/**
 * MirrorGit through the git CLI. `tokenVar` names the environment variable
 * holding the token for a repository and operation: a push to a mirror uses
 * the sync's own credential; a fetch uses the mirror credential for a mirror
 * and the ordinary one for its upstream.
 */
export function cliMirrorGit(
  run: (args: string[], cwd?: string) => Promise<string>,
  tokenVar: (repo: string, op: 'fetch' | 'push') => string = () => 'GH_TOKEN',
): MirrorGit {
  const helper = (v: string) =>
    '!f() { echo username=x-access-token; echo "password=$' + v + '"; }; f'
  const git = (cache: string, args: string[], repo?: string, op: 'fetch' | 'push' = 'fetch') =>
    run([
      'git',
      '-C',
      cache,
      '-c',
      'credential.helper=',
      '-c',
      `credential.helper=${helper(repo ? tokenVar(repo, op) : 'GH_TOKEN')}`,
      ...args,
    ])
  const ensure = async (cache: string) => {
    if (!existsSync(cache)) {
      mkdirSync(cache, { recursive: true })
      await run(['git', 'init', '--bare', '--quiet', cache])
    }
  }
  const url = (repo: string) => `https://github.com/${repo}.git`
  const ref = (repo: string, branch: string) => `refs/mirror/${repo.replace('/', '__')}/${branch}`
  return {
    async fetch(cache, repo, branch) {
      await ensure(cache)
      await git(
        cache,
        ['fetch', '--quiet', '--no-tags', url(repo), `+refs/heads/${branch}:${ref(repo, branch)}`],
        repo,
      )
      return (await git(cache, ['rev-parse', ref(repo, branch)])).trim()
    },
    async isAncestor(cache, a, b) {
      try {
        await git(cache, ['merge-base', '--is-ancestor', a, b])
        return true
      } catch {
        return false
      }
    },
    async workflows(cache, sha) {
      const out = await git(cache, ['ls-tree', '--name-only', sha, '.github/workflows/'])
      return out
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .sort()
    },
    async push(cache, repo, sha, branch) {
      // No `+` and no --force: GitHub refuses anything but a fast-forward.
      await git(cache, ['push', '--quiet', url(repo), `${sha}:refs/heads/${branch}`], repo, 'push')
    },
  }
}
