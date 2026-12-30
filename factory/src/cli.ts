// factory: the manager's rules as code. See factory/README.md.
import { parseArgs } from 'node:util'
import { loadConfig, upstreamOf } from './config.ts'
import { CliDiscobox, selfId } from './discobox.ts'
import { accessEnv, token } from './access.ts'
import { FetchGitHub } from './github.ts'
import { projectRead, projectWriterFor } from './status.ts'
import { projectSync, syncConfig } from './commands/project-sync.ts'
import { itemStatus } from './commands/item-status.ts'
import { MirrorStateFile, cliMirrorGit, mirrorSync } from './commands/mirror-sync.ts'
import { advisoriesScan, restAdvisories } from './commands/advisories.ts'
import { EventsStateFile, mirrorEvents, restMirrorItems } from './commands/mirror-events.ts'
import { heartbeat } from './commands/heartbeat.ts'
import {
  LaunchHold,
  LaunchQueue,
  RUNNER_LOCK,
  runLaunches,
  staleReview,
  startRunner,
} from './launchqueue.ts'
import type { LaunchDeps } from './commands/launch.ts'
import { LAUNCH_USAGE, launch, launchNext, parseLaunchArgv, realSystem } from './commands/launch.ts'
import { LaunchUsageError } from './launch.ts'
import { readHost, statusReport } from './commands/status.ts'
import { describe, enforceGates, executeAll } from './plan.ts'
import { RULES } from './rules/index.ts'
import { startActions } from './rules/longlived.ts'
import { FileWakeLog, stateDir } from './state.ts'
import { readHostRoom, readParked, readWorld } from './world.ts'
import { FileAliveLog, aliveReport } from './commands/alive.ts'
import { noGitHub } from './github.ts'
import { triageApply } from './commands/triage.ts'
import { buildSnapshot, normSend, stateFiles } from './commands/norm.ts'
import { labelRepos, syncLabels } from './commands/labels.ts'
import { QUEUE_USAGE, QueueFile, queueCommand } from './queue.ts'
import { wakeCommand } from './commands/wake.ts'
import { refreshSkills } from './commands/refresh-skills.ts'
import { checkoutBlocks, readSkills } from './skills.ts'
import { repoRoot } from './config.ts'
import { runOk } from './exec.ts'
import { join } from 'node:path'
import {
  addReaction,
  linkify,
  listen,
  postMessage,
  readSlackConfig,
  rememberThread,
} from './slack.ts'
import {
  parseDelegable,
  providerOf,
  providerRefusal,
  secretFor,
  type SecretRequest,
} from './archil-keys.ts'

const USAGE = `usage: factory <command> [--apply]

  heartbeat [--apply] [--only <rule>[,<rule>]]
      every heartbeat rule over one read of the boxes and GitHub; a dry run
      unless --apply. Rules: ${RULES.map((r) => r.name).join(', ')}
  notify [--channel ID] [--thread TS] <text>
      post to the owner's Slack channel (or --channel, a DM's) (slack.json in the state directory)
      as the factory's app; prints the message's ts.
  react <channel> <ts> <emoji>
      put an emoji reaction on a Slack message, as the factory's app.
  slack-listen
      hold the Slack Socket Mode connection and append the owner's mentions
      and DMs to slack-inbox.jsonl (run by .discobox/services/50-slack-listen.sh).
  alive
      whether the loop is alive: a full heartbeat in the last 30 minutes,
      and no flag unhandled for 2 hours. Exits 1 with one line each if not.
  status
      the host, sessions, long-lived boxes, mid-job workers, parked and
      untagged boxes, and credentials (start §3a). Read-only.
  start-boxes [--apply]
      start the long-lived boxes that are down, one at a time, copy the
      skills on main in, and re-arm them; skips held boxes, and Norm while
      it sleeps (start §3c).
  triage apply <repo> <n> [--apply]
      apply one issue's last triage verdict by hand (the heartbeat's
      triage-verdict rule does it on its own), and retire its triage box.
  norm send [--apply]
      Norm's snapshot: hourly at :35-:49, otherwise only when it changed;
      nothing 01:00-16:00 UTC (workers, long-lived.md).
  norm snapshot [--since ISO]
      print the snapshot Markdown (default: the last hour). Read-only.
  assign <owner/repo#N> <login> [--apply]
      assign someone to an issue or PR, only when an owner or co-owner asks
      (docs/labels.md, Assigned only when asked).
  item-status <owner/repo#N> [<Status>] [--apply]
      an issue's or PR's Status in the Factory project; with a Status (an
      option, or the status/* label it was), set it there, adding the item
      first. No status label is written.
  advisories [--apply]
      file one private mirror issue for each security advisory in triage or
      draft on an upstream that has a mirror; report reporting switched off
      or a failed read. Needs GH_ADVISORY_TOKEN and GH_SECURITY_TOKEN.
  mirror-events
      a line for each security mirror issue or PR changed since the last
      run (the security monitor runs it: github-repo monitors can't read the
      mirrors). Needs GH_SECURITY_TOKEN.
  mirror-sync [--apply] [--force-due]
      fast-forward each security mirror's default branch to its upstream's,
      when due (00, 06, 12 and 18 UTC, catching up after downtime) or with
      --force-due; a mirror ahead or diverged is reported, never forced.
  project-sync [--apply]
      put every open issue and PR in the Factory project with the Status its
      labels say, and closed ones at Done (docs/labels.md, Status in the
      Factory project); --apply needs github.project.statusWrite.
  labels [--apply] (--all | <repo>...)
      create or update the label set (docs/labels.md) as the owner.
  queue add|list|done|drop ...
      the loop's to-do list (start-loop, The to-do list):
${QUEUE_USAGE.replace(/^factory /gm, '        ')}
  wake <box> <text> [--apply]
      start a box if it sleeps, wait for its prompt, type one line; refuses
      the owner's boxes, Norm, and a box with a dialog open.
  refresh-skills [--apply] [<box>...]
      copy worker-skills/ into running long-lived boxes (or those named);
      the heartbeat's skills rule does it for the long-lived ones.
  launch ... [--apply]
      start one worker box (workers, Launch); a dry run unless --apply:
${LAUNCH_USAGE.replace(/^/gm, '      ')}

A dry run prints one line per action; nothing to do prints nothing.`

async function launchCommand(argv: string[]): Promise<number> {
  let parsed: ReturnType<typeof parseLaunchArgv>
  try {
    parsed = parseLaunchArgv(argv)
  } catch (e) {
    if (e instanceof LaunchUsageError) {
      console.error(`launch: ${e.message}`)
      return 2
    }
    throw e
  }
  const config = loadConfig()
  const gh = new FetchGitHub(await token(), projectRead(config))
  const deps: LaunchDeps = {
    config,
    dbx: new CliDiscobox(),
    gh,
    projects: projectWriterFor(config, gh),
    sys: realSystem(selfId()),
    print: (l) => console.log(l),
    printErr: (l) => console.error(l),
  }
  try {
    if (parsed.next) return await launchNext(deps, parsed.apply, parsed.only)
    return await launch(parsed.args!, deps, { apply: parsed.apply })
  } catch (e) {
    if (e instanceof LaunchUsageError) {
      console.error(`launch: ${e.message}`)
      return 2
    }
    throw e
  }
}

const print = (l: string): void => console.log(l)
const printErr = (l: string): void => console.error(l)

/** `--apply` taken out of an argv whose other words are positional (texts may start with -). */
function takeApply(argv: string[]): { apply: boolean; rest: string[] } {
  return { apply: argv.includes('--apply'), rest: argv.filter((a) => a !== '--apply') }
}

/**
 * Approves the pending provider key requests of discobox and vm workers
 * (Archil, boxd, Daytona, Boat; archil-keys.ts), each with the manager's own
 * delegable secret for that provider. A provider the manager holds no such
 * secret for is said, and waits for the owner.
 */
async function approveProviderKeys(
  dbx: CliDiscobox,
  print: (l: string) => void,
  printErr: (l: string) => void,
): Promise<void> {
  let requests: SecretRequest[]
  try {
    const out = await runOk(['discobox', 'secret', 'request', 'ls', '-o', 'json'], {
      timeoutMs: 60_000,
    })
    requests = (JSON.parse(out) as { secretRequests?: SecretRequest[] }).secretRequests ?? []
  } catch (e) {
    printErr(`provider-keys: requests not read: ${(e as Error).message}`)
    return
  }
  const pending = requests.filter((r) => r.status === 'pending')
  if (pending.length === 0) return
  const boxes = await dbx.list()
  let delegable = new Map<string, string[]>()
  try {
    delegable = parseDelegable(await runOk(['discobox-access', 'list'], { timeoutMs: 60_000 }))
  } catch (e) {
    printErr(`provider-keys: delegable secrets not read: ${(e as Error).message}`)
    return
  }
  const missing = new Set<string>()
  for (const r of pending) {
    if (providerRefusal(r, boxes)) continue
    const p = providerOf(r)!
    const secret = secretFor(p, delegable)
    if (!secret) {
      missing.add(p.name)
      continue
    }
    try {
      await runOk(['discobox', 'secret', 'request', 'approve', r.id, '--secret', secret], {
        timeoutMs: 60_000,
      })
      print(`provider-keys: approved ${r.id} (${p.name}) for ${r.sandboxId} with ${secret}`)
    } catch (e) {
      printErr(`provider-keys: ${r.id} not approved: ${(e as Error).message}`)
    }
  }
  for (const m of missing)
    print(`check provider-keys: no delegable ${m} secret; its requests wait for the owner`)
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === 'launch') return launchCommand(argv.slice(1))
  if (argv[0] === 'launch-runner') {
    await runLaunches(
      new LaunchQueue(),
      RUNNER_LOCK(),
      launchCommand,
      print,
      (key) => new FileWakeLog().forget(key),
      new LaunchHold(),
      async (e) =>
        e.key.startsWith('pr-review:')
          ? staleReview(e.key, await new CliDiscobox().list())
          : undefined,
      (() => {
        const w = loadConfig().workers
        return w.overflowPools.length > 0 ? w.overflowPools : [w.overflowPool]
      })(),
    )
    return 0
  }
  if (argv[0] === 'notify') {
    // factory notify [--thread TS] <text...>: one post to the owner's channel.
    const rest = argv.slice(1)
    const ti = rest.indexOf('--thread')
    const thread = (ti >= 0 ? rest.splice(ti, 2)[1] : undefined) || undefined
    // --channel: answer where the message came from (a DM, another channel).
    const ci = rest.indexOf('--channel')
    const where = ci >= 0 ? rest.splice(ci, 2)[1] : undefined
    const text = rest.join(' ').trim()
    // A flag it doesn't know is never posted as the message (2026-12-11 and
    // 2026-12-17: `notify --help` posted "--help" to #factory).
    if (/^--?[a-z]/i.test(text) && !text.includes(' ')) {
      printErr('usage: factory notify [--channel ID] [--thread TS] <text>')
      return 2
    }
    const token = process.env.SLACK_BOT_TOKEN
    if (!text || !token) {
      printErr(
        !token
          ? 'notify: no SLACK_BOT_TOKEN (eval "$(discobox-access env)")'
          : 'usage: factory notify [--channel ID] [--thread TS] <text>',
      )
      return 2
    }
    const channel = where ?? readSlackConfig().channel
    const repos = loadConfig().repos.map((r) => r.name)
    const ts = await postMessage(
      token,
      channel,
      linkify(text, repos, 'discobox-ai/discobox'),
      thread,
    )
    // A thread it posts in is one it's in: replies there reach it unmentioned.
    rememberThread(thread ?? ts)
    print(ts)
    return 0
  }
  if (argv[0] === 'react') {
    // factory react <channel> <ts> <emoji>: an emoji on a message.
    const [channel, ts, name] = argv.slice(1)
    const token = process.env.SLACK_BOT_TOKEN
    if (!channel || !ts || !name || !token) {
      printErr('usage: factory react <channel> <ts> <emoji> (SLACK_BOT_TOKEN set)')
      return 2
    }
    await addReaction(token, channel, ts, name)
    return 0
  }
  if (argv[0] === 'slack-listen') {
    // The token's current sentinel, from discobox-access, on every connect.
    const token = async (): Promise<string> => {
      const out = await runOk(['discobox-access', 'env', '--json'], { timeoutMs: 60_000 }).catch(
        () => '',
      )
      try {
        const v = (JSON.parse(out) as { variables?: Record<string, unknown> }).variables
          ?.SLACK_APP_TOKEN
        if (typeof v === 'string' && v) return v
      } catch {
        // Fall back to the environment.
      }
      return process.env.SLACK_APP_TOKEN ?? ''
    }
    if (!(await token())) {
      printErr('slack-listen: no SLACK_APP_TOKEN bound to this box')
      return 2
    }
    // The list is read again for each frame, so an edit to slack.json
    // applies without a restart.
    await listen(
      token,
      () => readSlackConfig().people,
      (l) => print(`${new Date().toISOString()} ${l}`),
      () => readSlackConfig().channel,
    )
  }
  if (argv[0] === 'queue')
    return queueCommand(argv.slice(1), new QueueFile(), new Date(), print, printErr)
  if (argv[0] === 'wake') {
    const { apply, rest } = takeApply(argv.slice(1))
    const [boxArg, ...words] = rest
    if (!boxArg || words.length === 0) {
      printErr('usage: factory wake <box> <text> [--apply]')
      return 2
    }
    return wakeCommand({
      config: loadConfig(),
      dbx: new CliDiscobox(),
      boxArg,
      line: words.join(' '),
      apply,
      print,
      printErr,
    })
  }
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      apply: { type: 'boolean', default: false },
      only: { type: 'string' },
      all: { type: 'boolean', default: false },
      since: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
      restamp: { type: 'boolean', default: false },
      'force-due': { type: 'boolean', default: false },
    },
  })
  const cmd = positionals[0]
  if (values.help || !cmd) {
    console.log(USAGE)
    return cmd || values.help ? 0 : 2
  }
  const config = loadConfig()
  // The security mirrors' REST calls go with their own credential.
  const mirrors = config.repos.filter((r) => r.mirrorOf).map((r) => r.name)
  if (mirrors.length > 0) {
    const sec =
      process.env.GH_SECURITY_TOKEN ||
      (await accessEnv().catch(() => ({}) as Record<string, string>)).GH_SECURITY_TOKEN
    if (sec) for (const m of mirrors) FetchGitHub.repoTokens.set(m, sec)
  }
  const dbx = new CliDiscobox()
  const wakes = new FileWakeLog()
  const skillsDir = join(repoRoot, 'worker-skills')

  switch (cmd) {
    case 'heartbeat': {
      const only = values.only
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const gh = new FetchGitHub(await token(), projectRead(config))
      const out = await heartbeat({
        config,
        gh,
        projects: projectWriterFor(config, gh),
        dbx,
        wakes,
        only,
        apply: values.apply,
        host: readHostRoom(),
        alive: new FileAliveLog(),
        enqueueLaunch: (argv, key) => {
          new LaunchQueue().add(key, argv)
          startRunner()
        },
        // The daily sponsor count (sponsor-count rule) posts here; with no
        // Slack token it says so and waits for a run that has one.
        notify: async (text) => {
          const t = process.env.SLACK_BOT_TOKEN || (await accessEnv()).SLACK_BOT_TOKEN
          if (!t) {
            printErr('check: no SLACK_BOT_TOKEN: the daily sponsor count waits for a run with one')
            return false
          }
          const repos = loadConfig().repos.map((r) => r.name)
          await postMessage(
            t,
            readSlackConfig().channel,
            linkify(text, repos, 'discobox-ai/discobox'),
          )
          return true
        },
        skills: {
          dir: skillsDir,
          read: async (boxes) =>
            readSkills({ dbx, boxes, dir: skillsDir, checkout: () => checkoutBlocks(repoRoot) }),
        },
      })
      // A queue left by a runner that stopped (a pool hold, a restart) drains
      // from here; a runner already going, or a hold, makes this one exit.
      if (values.apply && new LaunchQueue().read().length > 0) startRunner()
      // A discobox or vm worker's provider key request is approved here
      // (owner, 2026-12-09, widened 2026-12-11; archil-keys.ts); any other
      // request still waits for the owner.
      if (values.apply) await approveProviderKeys(dbx, print, printErr)
      for (const e of out.errors) console.error(e)
      if (!values.apply && out.actions.length > 0)
        console.error('(dry run: --apply acts on the lines above)')
      return out.errors.length > 0 ? 1 : 0
    }
    case 'alive': {
      const lines = aliveReport(new FileAliveLog().read(), new Date())
      for (const l of lines) console.log(l)
      return lines.length > 0 ? 1 : 0
    }
    case 'status': {
      const [boxes, host] = await Promise.all([dbx.list(), readHost()])
      const lines = statusReport({
        config,
        boxes,
        host,
        self: selfId(),
        parked: readParked(),
        now: new Date(),
      })
      for (const l of lines) console.log(l)
      return 0
    }
    case 'start-boxes': {
      const w = await readWorld({ config, gh: noGitHub, dbx, wakes, github: false })
      const { kept, refused } = enforceGates(startActions(w, { norm: true }), {
        config,
        runningWorkers: 0,
        runningTriage: 0,
      })
      for (const a of kept) console.log(describe(a))
      for (const r of refused) console.log(`refused ${describe(r.action)}: ${r.reason}`)
      if (!values.apply) {
        if (kept.length > 0) console.error('(dry run: --apply acts on the lines above)')
        return 0
      }
      // Each start copies worker-skills/ in before the re-arm line, when
      // it's what origin/main has (the heartbeat's skills rule says why not).
      const blocked = await checkoutBlocks(repoRoot)
      if (blocked) printErr(`skills not copied: ${blocked}`)
      const failures = await executeAll(kept, {
        gh: noGitHub,
        dbx,
        wakes,
        skillsDir: blocked ? undefined : skillsDir,
      })
      for (const f of failures) console.error(`FAILED ${describe(f.action)}: ${f.error}`)
      return failures.length > 0 ? 1 : 0
    }
    case 'triage': {
      const [, sub, repo, n] = positionals
      if (sub !== 'apply' || !repo || !Number.isInteger(Number(n))) {
        printErr('usage: factory triage apply <repo> <n> [--apply]')
        return 2
      }
      const gh = new FetchGitHub(await token(), projectRead(config))
      return triageApply(
        { config, gh, dbx, wakes, print, printErr, projects: projectWriterFor(config, gh) },
        repo,
        Number(n),
        values.apply,
      )
    }
    case 'norm': {
      const sub = positionals[1]
      const gh = new FetchGitHub(await token())
      if (sub === 'snapshot') {
        const now = new Date()
        const since =
          values.since ?? new Date(now.getTime() - 3600_000).toISOString().slice(0, 19) + 'Z'
        process.stdout.write(
          await buildSnapshot({ config, gh, boxes: await dbx.list(), since, now }),
        )
        return 0
      }
      if (sub !== 'send') {
        printErr('usage: factory norm send [--apply] | factory norm snapshot [--since ISO]')
        return 2
      }
      return normSend({
        config,
        gh,
        dbx,
        files: stateFiles(),
        now: new Date(),
        apply: values.apply,
        print,
        printErr,
      })
    }
    case 'assign': {
      // Only when an owner or co-owner asks (owner, 2026-12-11: "You should
      // not assign anyone to an issue unless you are asked to").
      const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(positionals[1] ?? '')
      const who = positionals[2]
      if (!m || !who) {
        printErr('usage: factory assign <owner/repo#N> <login> [--apply]')
        return 2
      }
      print(`assign ${who} to ${m[1]}#${m[2]}`)
      if (values.apply) await new FetchGitHub(await token()).addAssignee(m[1]!, Number(m[2]), who)
      return 0
    }
    case 'labels': {
      const repos = labelRepos(config, positionals.slice(1), values.all)
      if (repos.length === 0) {
        printErr('usage: factory labels [--apply] (--all | OWNER/REPO...)')
        return 2
      }
      return syncLabels({
        gh: new FetchGitHub(await token()),
        repos,
        apply: values.apply,
        print,
        printErr,
      })
    }
    case 'item-status':
      return itemStatus({
        config,
        gh: new FetchGitHub(await token()),
        ref: positionals[1],
        status: positionals.slice(2).join(' ') || undefined,
        apply: values.apply,
        restamp: values.restamp,
        print,
        printErr,
      })
    case 'advisories': {
      const env = { ...(await accessEnv()), ...process.env }
      const adv = env.GH_ADVISORY_TOKEN
      const sec = env.GH_SECURITY_TOKEN
      const ordinary = env.GH_TOKEN
      if (!adv || !sec || !ordinary) {
        printErr(
          'advisories: needs GH_ADVISORY_TOKEN, GH_SECURITY_TOKEN and GH_TOKEN (roles/README.md, Security mirrors)',
        )
        return 2
      }
      const api = restAdvisories(adv, sec, ordinary)
      return advisoriesScan({ config, api, mirrors: api, apply: values.apply, print })
    }
    case 'mirror-events': {
      const sec = FetchGitHub.repoTokens.values().next().value
      if (!sec) {
        printErr('mirror-events: needs GH_SECURITY_TOKEN (roles/README.md, Security mirrors)')
        return 2
      }
      return mirrorEvents({
        config,
        gh: restMirrorItems(sec),
        state: new EventsStateFile(join(stateDir(), 'mirror-events.json')),
        now: new Date(),
        print,
      })
    }
    case 'mirror-sync':
      // git reads the token through its credential helper. A mirror is
      // pushed with the sync's own credential, GH_SYNC_TOKEN, the only one
      // with Workflows write (owner, 2026-12-30: "Do #1"); until it is bound,
      // with the mirror credential, which can't push a workflow change. Its
      // upstream is fetched with the ordinary one (disco is private, and the
      // mirror tokens reach only the mirrors).
      {
        const env = { ...(await accessEnv()), ...process.env }
        const push = env.GH_SYNC_TOKEN || env.GH_SECURITY_TOKEN
        if (!push || !env.GH_TOKEN) {
          printErr(
            'mirror-sync: needs GH_TOKEN and GH_SYNC_TOKEN (roles/README.md, Security mirrors)',
          )
          return 2
        }
        process.env.GH_TOKEN = env.GH_TOKEN
        process.env.GH_MIRROR_PUSH_TOKEN = push
        process.env.GH_SECURITY_TOKEN = env.GH_SECURITY_TOKEN || push
      }
      return mirrorSync({
        config,
        git: cliMirrorGit(
          (args) => runOk(args, { timeoutMs: 600_000 }),
          (repo, op) =>
            !upstreamOf(config, repo)
              ? 'GH_TOKEN'
              : op === 'push'
                ? 'GH_MIRROR_PUSH_TOKEN'
                : 'GH_SECURITY_TOKEN',
        ),
        state: new MirrorStateFile(join(stateDir(), 'mirror-sync.json')),
        cacheDir: join(stateDir(), 'mirrors'),
        apply: values.apply,
        forceDue: values['force-due'],
        now: new Date(),
        print,
      })
    case 'project-sync':
      return projectSync({
        config,
        gh: new FetchGitHub(await token(), projectRead(syncConfig(config))),
        dbx,
        wakes,
        apply: values.apply,
        print,
        printErr,
      })
    case 'refresh-skills':
      return refreshSkills({
        dbx,
        skillsDir,
        dirty: () =>
          runOk(['git', 'status', '--porcelain', 'worker-skills'], {
            cwd: repoRoot,
            timeoutMs: 30_000,
          }),
        ids: positionals.slice(1),
        apply: values.apply,
        print,
        printErr,
      })
    default:
      console.error(`unknown command ${cmd}\n\n${USAGE}`)
      return 2
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`factory: ${(e as Error).message}`)
    process.exit(1)
  },
)
