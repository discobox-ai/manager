// manager.yaml, parsed with `yaml` and checked against a typed schema. A
// missing or mistyped key fails loudly, naming the key.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

/** `harness` (optional): the repository's own worker harness, over workers.harness. */
export type Repo = {
  name: string
  defaultBranch: string
  harness?: string
  /** A private repository: its boxes start with no source and clone it themselves. */
  private?: boolean
  /**
   * Public repositories every box for this one also gets, read-only, as
   * `discobox run -i OWNER/REPO[@REF]` (owner, 2026-12-17: "can we fix
   * this?", on vm boxes that couldn't read discobox's source).
   */
  includes?: string[]
  /**
   * A private security mirror of this upstream repository (owner,
   * 2026-12-29: "we can do a 1-to-1 mirror"). Its `main` moves only by
   * fast-forward from the upstream; its PRs are never merged, and an
   * approved fix moves to the upstream or to an advisory's private fork.
   */
  mirrorOf?: string
  /**
   * Who approves and decides for this repository when its work has no
   * sponsor, in place of the owner (owner, 2026-12-30, on disco: "why me?
   * why not [them]? [They are] the main dev for disco repo."). A GitHub
   * login. Assigning them to the issue makes them its sponsor.
   */
  approver?: string
}

/** A feature track (workers, Feature tracks): its epic's issues branch from `branch`. */
export type Track = { repo: string; branch: string; epic: number }

/** Someone the owner named to count as the owner (CLAUDE.md), by GitHub login and id. */
export type CoOwner = { login: string; id: number }

export type Config = {
  owner: string
  coOwners: CoOwner[]
  repos: Repo[]
  release: { repo: string; milestone: string; alsoIn: string[]; next: string }
  focus: string[]
  workers: {
    harness: string
    bugHarness: string
    /** The harness the factory's own boxes run: the long-lived ones and Norm (owner, 2026-12-07). */
    processHarness: string
    overflowPool: string
    /** Every overflow pool, when more than overflowPool; a new box goes to the one with the fewest of ours (owner, 2026-12-10). */
    overflowPools: string[]
    localMax: number
    localPool: string
    localGapSeconds: number
    overflowFirst: boolean
    /** No box starts, and none launches, on localPool (owner, 2026-12-08). */
    localClosed: boolean
    /** While localClosed: local-only jobs running on localPool at once, long-lived boxes not counted. */
    localOnlyMax: number
    paused: boolean
    pausedExcept: number[]
    stopped: boolean
    max: number
    pauseAfter: string
    triageMax: number
  }
  autoMerge: { enabled: boolean; author: string; repos: string[]; method: string; label: string }
  tracks: Track[]
  disk: { minFreeGiB: number; maxLoad: number }
  /**
   * forkOwner is the bot account now: it forks, pushes and comments. formerBots
   * are accounts that were the bot: what they wrote still counts as the bot's
   * while their open PRs finish (owner, 2026-12-16).
   */
  github: { forkOwner: string; formerBots: string[]; project?: ProjectConfig }
}

/**
 * Where an issue's or PR's status lives (owner, 2026-12-16: the org-wide
 * Factory project's Status field, one-to-one with the status/* labels;
 * docs/labels.md, Status in the Factory project). `statusWrite` also sets
 * the project's Status wherever a status label is set (labels stay the
 * truth); `statusSource: project` reads status from the project and writes
 * it only there.
 */
export type ProjectConfig = {
  /** The organization that owns the project. */
  owner: string
  number: number
  statusWrite: boolean
  statusSource: 'labels' | 'project'
  /**
   * When the project became the source (ISO time). Status changes before it
   * are read from the labels' events, after it from the project's: the
   * Status the migration and dual write set as the bot only copied the
   * labels, and would otherwise restart every "since" (waiting-external's
   * 30 days, an owner's answer, a verdict). Unset: the project's alone.
   */
  cutoverAt?: string
}

/** The repository root: two levels above factory/src. */
export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export class ConfigError extends Error {}

type Obj = Record<string, unknown>

function obj(v: unknown, path: string): Obj {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    throw new ConfigError(`manager.yaml: ${path} must be a mapping`)
  }
  return v as Obj
}

function str(o: Obj, key: string, path: string): string {
  const v = o[key]
  if (typeof v !== 'string') throw new ConfigError(`manager.yaml: ${path}.${key} must be a string`)
  return v
}

function num(o: Obj, key: string, path: string): number {
  const v = o[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new ConfigError(`manager.yaml: ${path}.${key} must be a number`)
  }
  return v
}

function bool(o: Obj, key: string, path: string): boolean {
  const v = o[key]
  if (typeof v !== 'boolean')
    throw new ConfigError(`manager.yaml: ${path}.${key} must be true or false`)
  return v
}

function list(o: Obj, key: string, path: string): unknown[] {
  const v = o[key]
  if (!Array.isArray(v)) throw new ConfigError(`manager.yaml: ${path}.${key} must be a list`)
  return v
}

function strList(o: Obj, key: string, path: string): string[] {
  return list(o, key, path).map((x, i) => {
    if (typeof x !== 'string')
      throw new ConfigError(`manager.yaml: ${path}.${key}[${i}] must be a string`)
    return x
  })
}

function projectConfig(v: unknown): ProjectConfig {
  const p = obj(v, 'github.project')
  const source = p.statusSource === undefined ? 'labels' : str(p, 'statusSource', 'github.project')
  if (source !== 'labels' && source !== 'project')
    throw new ConfigError('manager.yaml: github.project.statusSource must be labels or project')
  return {
    owner: str(p, 'owner', 'github.project'),
    number: num(p, 'number', 'github.project'),
    statusWrite: p.statusWrite === undefined ? false : bool(p, 'statusWrite', 'github.project'),
    statusSource: source,
    ...cutoverAt(p),
  }
}

function cutoverAt(p: Record<string, unknown>): { cutoverAt?: string } {
  if (p.cutoverAt === undefined) return {}
  const at = str(p, 'cutoverAt', 'github.project')
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at) || Number.isNaN(Date.parse(at)))
    throw new ConfigError(
      'manager.yaml: github.project.cutoverAt must be a UTC time like "2026-12-16T21:00:00Z"',
    )
  return { cutoverAt: at }
}

export function parseConfig(text: string): Config {
  const root = obj(parse(text), '(top level)')
  const w = obj(root.workers, 'workers')
  const rel = obj(root.release, 'release')
  const am = obj(root.autoMerge, 'autoMerge')
  const disk = obj(root.disk, 'disk')
  const gh = obj(root.github, 'github')
  const repos = list(root, 'repos', '').map((r, i) => {
    const o = obj(r, `repos[${i}]`)
    const name = str(o, 'name', `repos[${i}]`)
    if (!/^[\w.-]+\/[\w.-]+$/.test(name))
      throw new ConfigError(`manager.yaml: repos[${i}].name ${name} is not owner/name`)
    const repo: Repo = { name, defaultBranch: str(o, 'defaultBranch', `repos[${i}]`) }
    if (o.harness !== undefined) repo.harness = str(o, 'harness', `repos[${i}]`)
    if (o.private !== undefined) repo.private = bool(o, 'private', `repos[${i}]`)
    if (o.mirrorOf !== undefined) repo.mirrorOf = str(o, 'mirrorOf', `repos[${i}]`)
    if (o.approver !== undefined) {
      repo.approver = str(o, 'approver', `repos[${i}]`)
      if (!/^[A-Za-z0-9-]+$/.test(repo.approver))
        throw new ConfigError(
          `manager.yaml: repos[${i}].approver ${repo.approver} is not a GitHub login`,
        )
    }
    if (o.includes !== undefined) {
      repo.includes = list(o, 'includes', `repos[${i}]`).map((x, j) => {
        if (typeof x !== 'string' || !/^[\w.-]+\/[\w.-]+(@[\w./-]+)?$/.test(x))
          throw new ConfigError(`manager.yaml: repos[${i}].includes[${j}] is not owner/name[@ref]`)
        return x
      })
    }
    return repo
  })
  const tracks = list(root, 'tracks', '').map((t, i) => {
    const o = obj(t, `tracks[${i}]`)
    return {
      repo: str(o, 'repo', `tracks[${i}]`),
      branch: str(o, 'branch', `tracks[${i}]`),
      epic: num(o, 'epic', `tracks[${i}]`),
    }
  })
  if (repos.length === 0) throw new ConfigError('manager.yaml: repos is empty')
  // A private source never reaches a box launched from a box (launch.ts).
  for (const r of repos)
    for (const inc of r.includes ?? [])
      if (repos.some((p) => p.private && p.name === inc.split('@')[0]))
        throw new ConfigError(`manager.yaml: ${r.name} includes ${inc}, which is private`)
  // A security mirror is private, mirrors a watched repository with the same
  // default branch, and is the only mirror of it.
  for (const r of repos) {
    if (r.mirrorOf === undefined) continue
    const up = repos.find((p) => p.name === r.mirrorOf)
    if (!up)
      throw new ConfigError(`manager.yaml: ${r.name} mirrors ${r.mirrorOf}, which isn't in repos`)
    if (!r.private)
      throw new ConfigError(`manager.yaml: ${r.name} is a mirror, so it must be private: true`)
    if (up.mirrorOf !== undefined)
      throw new ConfigError(`manager.yaml: ${r.name} mirrors ${up.name}, which is itself a mirror`)
    if (up.defaultBranch !== r.defaultBranch)
      throw new ConfigError(
        `manager.yaml: ${r.name} and its upstream ${up.name} have different default branches`,
      )
    if (repos.filter((p) => p.mirrorOf === r.mirrorOf).length > 1)
      throw new ConfigError(`manager.yaml: ${r.mirrorOf} has more than one mirror`)
  }
  const pausedExcept = list(w, 'pausedExcept', 'workers').map((x, i) => {
    if (typeof x !== 'number' || !Number.isInteger(x)) {
      throw new ConfigError(`manager.yaml: workers.pausedExcept[${i}] must be an issue number`)
    }
    return x
  })
  const coOwners = (Array.isArray(root.coOwners) ? root.coOwners : []).map((x, i) => {
    const o = x as Record<string, unknown>
    if (typeof o?.login !== 'string' || typeof o?.id !== 'number')
      throw new ConfigError(`manager.yaml: coOwners[${i}] needs a login and a numeric id`)
    return { login: o.login, id: o.id }
  })
  return {
    owner: str(root, 'owner', ''),
    coOwners,
    repos,
    release: {
      repo: str(rel, 'repo', 'release'),
      milestone: str(rel, 'milestone', 'release'),
      alsoIn: strList(rel, 'alsoIn', 'release'),
      next: str(rel, 'next', 'release'),
    },
    focus: strList(root, 'focus', ''),
    workers: {
      harness: str(w, 'harness', 'workers'),
      bugHarness: str(w, 'bugHarness', 'workers'),
      processHarness: str(w, 'processHarness', 'workers'),
      overflowPool: str(w, 'overflowPool', 'workers'),
      overflowPools:
        (w as Record<string, unknown>).overflowPools === undefined
          ? []
          : strList(w, 'overflowPools', 'workers'),
      localMax: num(w, 'localMax', 'workers'),
      localPool: str(w, 'localPool', 'workers'),
      localGapSeconds: num(w, 'localGapSeconds', 'workers'),
      overflowFirst: bool(w, 'overflowFirst', 'workers'),
      localClosed: w.localClosed === undefined ? false : bool(w, 'localClosed', 'workers'),
      localOnlyMax: w.localOnlyMax === undefined ? 2 : num(w, 'localOnlyMax', 'workers'),
      paused: bool(w, 'paused', 'workers'),
      pausedExcept,
      stopped: bool(w, 'stopped', 'workers'),
      max: num(w, 'max', 'workers'),
      pauseAfter: str(w, 'pauseAfter', 'workers'),
      triageMax: num(w, 'triageMax', 'workers'),
    },
    autoMerge: {
      enabled: bool(am, 'enabled', 'autoMerge'),
      author: str(am, 'author', 'autoMerge'),
      repos: strList(am, 'repos', 'autoMerge'),
      method: str(am, 'method', 'autoMerge'),
      label: str(am, 'label', 'autoMerge'),
    },
    tracks,
    disk: { minFreeGiB: num(disk, 'minFreeGiB', 'disk'), maxLoad: num(disk, 'maxLoad', 'disk') },
    github: {
      forkOwner: str(gh, 'forkOwner', 'github'),
      formerBots: gh.formerBots === undefined ? [] : strList(gh, 'formerBots', 'github'),
      ...(gh.project === undefined ? {} : { project: projectConfig(gh.project) }),
    },
  }
}

export function loadConfig(path = join(repoRoot, 'manager.yaml')): Config {
  return parseConfig(readFileSync(path, 'utf8'))
}

/** The bot account the manager and its workers act as: it writes, forks and pushes. */
export const botLogin = (c: Config): string => c.github.forkOwner

/**
 * Every login whose words count as the bot's: the bot and any former bot
 * account (owner, 2026-12-16). Read with this; write and push as botLogin.
 */
export const botLogins = (c: Pick<Config, 'github'>): string[] => [
  c.github.forkOwner,
  ...(c.github.formerBots ?? []),
]

/** Whether a login is the bot, now or formerly. */
export const isBotLogin = (c: Pick<Config, 'github'>, login: string): boolean =>
  botLogins(c).includes(login)

/** The owner's GitHub login and every co-owner's: whose words count as the owner's. */
export const owners = (c: Pick<Config, 'owner' | 'coOwners'>): string[] => [
  c.owner,
  ...(c.coOwners ?? []).map((o) => o.login),
]

/** Whether login is who, or one of who (a login or a set of them, such as botLogins). */
export const loginIn = (who: string | readonly string[], login: string): boolean =>
  typeof who === 'string' ? login === who : who.includes(login)

/** The security mirror of an upstream repository, if it has one. */
export const mirrorFor = (c: Config, upstream: string): Repo | undefined =>
  c.repos.find((r) => r.mirrorOf === upstream)

/** A repository's upstream when it is a security mirror. */
export const upstreamOf = (c: Config, repo: string): string | undefined =>
  c.repos.find((r) => r.name === repo)?.mirrorOf

/** Who approves for a repository's unsponsored work: its `approver`, else the owner. */
export const approverFor = (c: Config, repo: string): string =>
  c.repos.find((r) => r.name === repo)?.approver ?? c.owner
