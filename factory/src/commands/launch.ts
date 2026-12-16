// factory launch: start one worker box (src/launch.ts computes it), and
// factory launch next: pick the next issue and its skill (src/next.ts), then
// launch that. A dry run unless --apply.
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'
import { homedir, loadavg } from 'node:os'
import { dirname, join } from 'node:path'
import { accessEnv, delegatedGitHubSecret } from '../access.ts'
import type { Config } from '../config.ts'
import { repoRoot } from '../config.ts'
import type { BoxLauncher, Discobox } from '../discobox.ts'
import { runOk } from '../exec.ts'
import type { GitHub, IssueDetail, IssueReader, Queue } from '../github.ts'
import type { LaunchArgs, LaunchPlan } from '../launch.ts'
import { describePlan, inProgressComment, LaunchUsageError, planLaunch } from '../launch.ts'
import type { Candidate } from '../next.ts'
import { blocked, missingLabels, rank, route } from '../next.ts'
import { stateDir } from '../state.ts'
import { capacity } from '../world.ts'
import type { ProjectStatus } from '../status.ts'
import { PROJECT_STATUS, statusView } from '../status.ts'
import { LAUNCH_BOX_UNFINISHED, LAUNCH_POOL_DOWN, LaunchHold } from '../launchqueue.ts'

export const LAUNCH_USAGE = `factory launch <skill> --repo OWNER/NAME [--issue N] [--pr N] [--job JOB] [-p PROMPT]
                [--role ROLE] [--base BRANCH] [--harness H] [--bind SECRET:VAR@HOSTS]...
                [-i OWNER/REPO[@REF]]... [--no-source] [--no-label] [--pool POOL] [--local]
                [--ignore-load] [--ignore-pause] [--owner-local] [--apply]
factory launch next [--repo OWNER/NAME --issue N [--owner-go]] [--apply]`

/** The host and this checkout: what a launch reads beyond GitHub and `discobox ls`. */
export interface System {
  self: string
  nowSec(): number
  host(): { load1: number; freeGiB: number }
  checkout(): Promise<{ clean: boolean; atOriginMain: boolean }>
  ghSecret(): Promise<string>
  /** Pools held after a failed source delivery (launchqueue.ts, LaunchHold). */
  heldPools?(): string[]
  /** Holds a pool that couldn't deliver a new box its source. */
  holdPool?(pool: string, why: string): void
  /** The environment `discobox run` gets: discobox-access's exports and the git helper. */
  runEnv(): Promise<NodeJS.ProcessEnv>
  lastLocalLaunch(): number | undefined
  recordLocalLaunch(sec: number): void
  skillRole(skill: string): string | undefined
  roleExists(role: string): boolean
  skillsDir: string
}

export type LaunchDeps = {
  config: Config
  dbx: Discobox & BoxLauncher
  gh: GitHub & IssueReader
  sys: System
  print: (line: string) => void
  printErr: (line: string) => void
  /** Sets project Status, while manager.yaml github.project writes it (src/status.ts). */
  projects?: ProjectStatus
}

const LAST_LOCAL = () => join(stateDir(), 'last-local-launch')

/** The role a worker skill's frontmatter names (`discobox.role:`), '' for none. */
export function frontmatterRole(skillMd: string): string {
  const fm = /^---\n([\s\S]*?)\n---/.exec(skillMd)?.[1] ?? ''
  return /^\s*discobox\.role:\s*(\S+)/m.exec(fm)?.[1] ?? ''
}

export function realSystem(self: string): System {
  const git = (...args: string[]) => runOk(['git', ...args], { cwd: repoRoot, timeoutMs: 60_000 })
  return {
    self,
    heldPools: () => new LaunchHold().held(),
    holdPool: (pool, why) => void new LaunchHold().set(pool, why),
    nowSec: () => Math.floor(Date.now() / 1000),
    host: () => {
      const fs = statfsSync('/')
      return {
        load1: loadavg()[0] ?? 0,
        freeGiB: Math.floor((fs.bavail * fs.bsize) / 2 ** 30),
      }
    },
    async checkout() {
      // Only what a launch reads from this checkout must match main: the
      // skills it installs (--skills worker-skills/) and the role policies it
      // binds (roles/). Another session's edit elsewhere (the dashboard)
      // doesn't hold every launch (2026-12-09: a dashboard feature in
      // progress held #2311's flake worker and a rebase).
      const clean =
        (await git('status', '--porcelain', '--', 'worker-skills', 'roles')).trim() === ''
      await git('fetch', '-q', 'origin', 'main')
      const [head, main] = await Promise.all([
        git('rev-parse', 'HEAD'),
        git('rev-parse', 'origin/main'),
      ])
      return { clean, atOriginMain: head.trim() === main.trim() }
    },
    async ghSecret() {
      return delegatedGitHubSecret(
        await runOk(['discobox-access', 'list', '-json'], {
          timeoutMs: 60_000,
        }),
      )
    },
    async runEnv() {
      // `discobox run` reads the repository and --skills with this box's git,
      // which has no login. The box's own DISCOBOX_* environment already
      // reaches the right server; leave it alone.
      const helper = '!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f'
      return {
        ...process.env,
        ...(await accessEnv()),
        GIT_CONFIG_COUNT: '2',
        GIT_CONFIG_KEY_0: 'credential.helper',
        GIT_CONFIG_VALUE_0: '',
        GIT_CONFIG_KEY_1: 'credential.helper',
        GIT_CONFIG_VALUE_1: helper,
      }
    },
    lastLocalLaunch() {
      try {
        const n = Number(readFileSync(LAST_LOCAL(), 'utf8').trim())
        return Number.isFinite(n) ? n : undefined
      } catch {
        return undefined
      }
    },
    recordLocalLaunch(sec) {
      mkdirSync(dirname(LAST_LOCAL()), { recursive: true })
      writeFileSync(LAST_LOCAL(), `${sec}\n`)
    },
    skillRole(skill) {
      const p = join(repoRoot, 'worker-skills', skill, 'SKILL.md')
      if (!/^[\w.-]+$/.test(skill) || !existsSync(p)) return undefined
      return frontmatterRole(readFileSync(p, 'utf8'))
    },
    roleExists: (role) =>
      /^[\w.-]+$/.test(role) && existsSync(join(repoRoot, 'roles', `${role}.json`)),
    skillsDir: join(repoRoot, 'worker-skills'),
  }
}

/**
 * launch next for one issue. `ownerGo`: the owner or a co-owner said, in
 * their own words, that this issue's work goes ahead (owner, 2026-12-11:
 * "2270 continues"), which stands in for an assignee's status/ready.
 */
export type Only = { repo: string; issue: number; ownerGo?: boolean }

/** `factory launch` argv (after `launch`): the old scripts/launch flags. */
export function parseLaunchArgv(argv: string[]): {
  args?: LaunchArgs
  next: boolean
  /** launch next for this issue only: its skill routed as Next up would. */
  only?: Only
  apply: boolean
} {
  const rest = [...argv]
  let apply = false
  let dryRun = false
  const flags: string[] = []
  const positional: string[] = []
  const a: Partial<LaunchArgs> & { includes: string[]; binds: string[] } = {
    includes: [],
    binds: [],
  }
  const value = (flag: string): string => {
    const v = rest.shift()
    if (v === undefined) throw new LaunchUsageError(`${flag} needs a value`)
    return v
  }
  while (rest.length > 0) {
    const f = rest.shift()!
    switch (f) {
      case '--repo':
        a.repo = value(f)
        break
      case '--issue': {
        const v = value(f)
        if (!/^\d+$/.test(v)) throw new LaunchUsageError(`--issue takes a number, not ${v}`)
        a.issue = Number(v)
        break
      }
      case '--pr': {
        const v = value(f)
        if (!/^\d+$/.test(v)) throw new LaunchUsageError(`--pr takes a number, not ${v}`)
        a.pr = Number(v)
        break
      }
      case '--job':
        a.job = value(f)
        break
      case '-p':
      case '--prompt':
        a.prompt = value(f)
        break
      case '--role':
        a.role = value(f)
        break
      case '--base':
        a.base = value(f)
        break
      case '--harness':
        a.harness = value(f)
        break
      case '-i':
      case '--include':
        a.includes.push(value(f))
        break
      case '--bind':
        a.binds.push(value(f))
        break
      case '--pool':
        a.pool = value(f)
        break
      case '--no-source':
      case '--no-label':
      case '--local':
      case '--ignore-load':
      case '--ignore-pause':
      case '--owner-local':
      case '--owner-go':
        flags.push(f)
        break
      case '--apply':
        apply = true
        break
      case '--dry-run':
        // The default, and it wins over --apply: a line that says dry run never launches.
        dryRun = true
        break
      default:
        if (f.startsWith('-')) throw new LaunchUsageError(`unknown argument: ${f}`)
        positional.push(f)
    }
  }
  if (positional[0] === 'next') {
    if (positional.length > 1 || (a.repo === undefined) !== (a.issue === undefined))
      throw new LaunchUsageError('launch next takes --repo and --issue together, or neither')
    const go = flags.includes('--owner-go')
    if (go && a.issue === undefined)
      throw new LaunchUsageError(
        '--owner-go names one issue: launch next --repo R --issue N --owner-go',
      )
    const only =
      a.repo && a.issue !== undefined
        ? { repo: a.repo, issue: a.issue, ...(go ? { ownerGo: true } : {}) }
        : undefined
    return { next: true, ...(only ? { only } : {}), apply: apply && !dryRun }
  }
  if (positional.length !== 1) throw new LaunchUsageError(`usage: ${LAUNCH_USAGE}`)
  return {
    next: false,
    apply: apply && !dryRun,
    args: {
      skill: positional[0]!,
      repo: a.repo ?? '',
      issue: a.issue,
      ...(a.pr !== undefined ? { pr: a.pr } : {}),
      job: a.job,
      prompt: a.prompt,
      role: a.role,
      base: a.base,
      harness: a.harness,
      includes: a.includes,
      binds: a.binds,
      pool: a.pool,
      noSource: flags.includes('--no-source'),
      noLabel: flags.includes('--no-label'),
      local: flags.includes('--local'),
      ignoreLoad: flags.includes('--ignore-load'),
      ignorePause: flags.includes('--ignore-pause'),
      ...(flags.includes('--owner-local') ? { ownerLocal: true } : {}),
    },
  }
}

/** Reads every fact, plans, prints; with apply and no refusal, launches. Returns the exit code. */
export async function launch(
  args: LaunchArgs,
  deps: LaunchDeps,
  opts: { apply: boolean; issue?: IssueDetail },
): Promise<number> {
  const { config, sys } = deps
  const issue =
    opts.issue ??
    (args.issue !== undefined && args.repo
      ? await deps.gh.readIssue(args.repo, args.issue)
      : undefined)
  const epics = new Map<number, string>()
  if (args.issue !== undefined && !args.base) {
    for (const t of config.tracks.filter((t) => t.repo === args.repo)) {
      epics.set(t.epic, (await deps.gh.readIssue(t.repo, t.epic)).body)
    }
  }
  const [boxes, checkout, ghSecret] = await Promise.all([
    deps.dbx.list(),
    sys.checkout(),
    sys.ghSecret(),
  ])
  const { plan, refusals } = planLaunch(args, {
    config,
    boxes,
    self: sys.self,
    host: sys.host(),
    nowSec: sys.nowSec(),
    lastLocalLaunch: sys.lastLocalLaunch(),
    checkout,
    skillRole: (s) => sys.skillRole(s),
    roleExists: (r) => sys.roleExists(r),
    issue,
    epics,
    ghSecret,
    skillsDir: sys.skillsDir,
    heldPools: sys.heldPools?.() ?? [],
  })
  for (const l of describePlan(plan)) deps.print(l)
  for (const r of refusals) deps.printErr(`refused: ${r.message}  (${r.cites})`)
  if (refusals.length > 0) return 1
  if (!opts.apply) {
    deps.printErr('(dry run: --apply launches it)')
    return 0
  }
  const r = await executeLaunch(plan, deps)
  // A box made but left untagged or unlabelled is not a failed launch: a
  // second one would duplicate it (2026-12-09: three untagged pr-review boxes
  // on a down archil pool, each relaunched by the next heartbeat).
  if (r.ok) return 0
  if (r.poolDown) return LAUNCH_POOL_DOWN
  return r.id ? LAUNCH_BOX_UNFINISHED : 1
}

/**
 * Runs the box, then tags it and moves its issue. Returns the box id ('' when
 * no box was made) and whether every step after the run succeeded.
 */
export async function executeLaunch(
  p: LaunchPlan,
  deps: LaunchDeps,
): Promise<{ id: string; ok: boolean; poolDown?: boolean }> {
  const { sys } = deps
  const out = await deps.dbx.run(p.runArgs, await sys.runEnv())
  const text = `${out.stdout}${out.stderr}`
  for (const l of text.trimEnd().split('\n').slice(-3)) if (l) deps.printErr(l)
  const id = /sbx_[a-z0-9]+/.exec(text)?.[0] ?? ''
  if (id && !p.pool) sys.recordLocalLaunch(sys.nowSec())
  if (!id) {
    deps.printErr(
      "launch: no box ID in the output. A launch that errors can still make a box: look in 'discobox ls' before launching again",
    )
    return { id: '', ok: false }
  }
  let ok = true
  try {
    await deps.dbx.tag(id, p.tags, p.description || undefined)
  } catch (e) {
    ok = false
    deps.printErr(`FAILED tag ${id}: ${(e as Error).message}`)
    // The pool never delivered its source (2026-12-09: archil's pool agent
    // not ready): the box has never run, and would start untagged once the
    // pool recovers. Remove it; the launch is retried after a hold.
    if (/is awaiting source/.test(text)) {
      sys.holdPool?.(p.pool || deps.config.workers.localPool, `it couldn't deliver ${id}'s source`)
      try {
        await deps.dbx.rm(id)
        deps.printErr(`removed ${id}: its pool never delivered its source`)
        return { id: '', ok: false, poolDown: true }
      } catch (err) {
        deps.printErr(`could not remove ${id}: ${(err as Error).message}`)
        return { id, ok: false, poolDown: true }
      }
    }
  }
  const a = p.args
  if (p.relabel && a.issue !== undefined) {
    // In progress always names its box (owner, 2026-11-16): the label is set
    // only here, after the box exists, and the issue says which box it is.
    // With the Factory project on (src/status.ts), its Status is set too, or
    // instead once status comes from the project.
    const mode = p.relabel.project ?? 'labels'
    try {
      if (mode !== 'project') {
        for (const l of p.relabel.remove) await deps.gh.removeLabel(a.repo, a.issue, l)
        await deps.gh.addLabels(a.repo, a.issue, ['status/in-progress'])
      }
      if (mode !== 'labels') {
        if (!deps.projects) throw new Error('no project writer for github.project')
        await deps.projects.set(
          { repo: a.repo, number: a.issue },
          PROJECT_STATUS['status/in-progress']!,
          { itemId: p.relabel.itemId, contentId: p.relabel.contentId },
        )
      }
      await deps.gh.comment(a.repo, a.issue, inProgressComment(p.job, id))
    } catch (e) {
      ok = false
      deps.printErr(`FAILED to label ${a.repo}#${a.issue} in progress: ${(e as Error).message}`)
    }
  }
  deps.print(id)
  return { id, ok }
}

/** At most this many issues are read whole looking for one that can start. */
const MAX_READS = 20

export type Pick = {
  cand: Candidate
  detail: IssueDetail
  skill: string
  prompt?: string
  why: string
}

/**
 * The next issue that can start, and its skill, printing why; undefined
 * when none can. Untriaged issues in a repository that isn't migrated are
 * left to a migrate-labels worker (gates.md).
 */
export async function pickNext(deps: LaunchDeps, only?: Only): Promise<Pick | undefined> {
  const { config } = deps
  const queues: Queue[] = []
  const failed: string[] = []
  await Promise.all(
    config.repos
      .filter((r) => !only || r.name === only.repo)
      .map(async (r) => {
        try {
          queues.push(await deps.gh.readQueue(r.name))
        } catch (e) {
          failed.push(`${r.name}: not read: ${(e as Error).message}`)
        }
      }),
  )
  for (const f of failed) deps.printErr(f)
  for (const q of queues) {
    const missing = missingLabels(q)
    const untriaged = q.issues.filter(
      (i) => !statusView(config, i).some((l) => l.startsWith('status/')),
    )
    if (missing.length > 0 && untriaged.length > 0)
      deps.printErr(
        `${q.repo} is not migrated (no ${missing.join(', ')}): ${untriaged.length} untriaged issues wait for a migrate-labels worker`,
      )
  }
  const boxes = await deps.dbx.list()
  const n = capacity(boxes, config, deps.sys.self)
  const triageFull = n.triage >= config.workers.triageMax
  const skipped = new Map<string, number>()
  let reads = 0
  let pick: Pick | undefined
  let matched = false
  for (const cand of rank(queues, config, only?.ownerGo ? only : undefined)) {
    // The heartbeat's ready-launch names its issue (2026-12-09: a queued
    // launch for vm#292 ran a bare next, which started another issue).
    if (only && (cand.issue.repo !== only.repo || cand.issue.number !== only.issue)) continue
    matched = true
    const why = blocked(cand, { config, boxes, triageFull, ownerGo: !!only?.ownerGo })
    if (why) {
      const k = why.startsWith('held by') ? 'held by a live box' : why
      skipped.set(k, (skipped.get(k) ?? 0) + 1)
      continue
    }
    if (reads >= MAX_READS) break
    reads++
    const i = cand.issue
    let detail: IssueDetail
    try {
      detail = await deps.gh.readIssue(i.repo, i.number)
    } catch (e) {
      deps.printErr(`skip ${i.repo}#${i.number}: not read: ${(e as Error).message}`)
      continue
    }
    const r = route(cand, detail)
    if ('skip' in r) {
      deps.printErr(`skip ${i.repo}#${i.number}: ${r.skip}`)
      continue
    }
    pick = {
      cand,
      detail,
      skill: r.skill,
      prompt: r.prompt,
      why: `${cand.why}; ${r.why}`,
    }
    break
  }
  if (skipped.size > 0)
    deps.printErr(
      `skipped: ${[...skipped].map(([k, v]) => `${v} ${k}`).join(', ')} (${n.workers}/${config.workers.max} workers, ${n.triage}/${config.workers.triageMax} triage)`,
    )
  if (pick) {
    const i = pick.cand.issue
    deps.print(`next: ${i.repo}#${i.number} (${i.title}) gets ${pick.skill}: ${pick.why}`)
  } else if (only && !matched) {
    // Say why the named issue didn't start (2026-12-11: --owner-go printed
    // nothing for an issue that wasn't ready or triaged).
    const q = queues.find((x) => x.repo === only.repo)
    const i = q?.issues.find((x) => x.number === only.issue)
    deps.printErr(
      i
        ? `${only.repo}#${only.issue} not started: it's ${
            statusView(config, i)
              .filter((l) => l.startsWith('status/'))
              .join(', ') || 'unlabelled'
          }, and only status/ready (or status/triaged with --owner-go) starts`
        : `${only.repo}#${only.issue} not started: not an open issue in the queue`,
    )
  }
  return pick
}

export async function launchNext(deps: LaunchDeps, apply: boolean, only?: Only): Promise<number> {
  const pick = await pickNext(deps, only)
  // Nothing started for the issue named: not done, so the launch runner hands
  // its key back and the heartbeat queues it again (2026-12-09: #2297's
  // launch started nothing and its key held it for six hours).
  if (!pick) return only ? 1 : 0
  const i = pick.cand.issue
  return launch(
    {
      skill: pick.skill,
      repo: i.repo,
      issue: i.number,
      prompt: pick.prompt,
      includes: [],
      binds: [],
      noSource: false,
      noLabel: false,
      local: false,
      ignoreLoad: false,
      ignorePause: false,
    },
    deps,
    { apply, issue: pick.detail },
  )
}
