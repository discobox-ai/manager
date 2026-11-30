// factory: the manager's rules as code. See factory/README.md.
import { parseArgs } from 'node:util'
import { loadConfig } from './config.ts'
import { CliDiscobox, selfId } from './discobox.ts'
import { token } from './access.ts'
import { FetchGitHub } from './github.ts'
import { heartbeat } from './commands/heartbeat.ts'
import type { LaunchDeps } from './commands/launch.ts'
import { LAUNCH_USAGE, launch, launchNext, parseLaunchArgv, realSystem } from './commands/launch.ts'
import { LaunchUsageError } from './launch.ts'
import { readHost, statusReport } from './commands/status.ts'
import { describe, enforceGates, executeAll } from './plan.ts'
import { RULES } from './rules/index.ts'
import { startActions } from './rules/longlived.ts'
import { FileWakeLog } from './state.ts'
import { readParked, readWorld } from './world.ts'
import type { GitHub } from './github.ts'

const USAGE = `usage: factory <command> [--apply]

  heartbeat [--apply] [--only <rule>[,<rule>]]
      every heartbeat rule over one read of the boxes and GitHub; a dry run
      unless --apply. Rules: ${RULES.map((r) => r.name).join(', ')}
  status
      the host, sessions, long-lived boxes, mid-job workers, parked and
      untagged boxes, and credentials (start §3a). Read-only.
  start-boxes [--apply]
      start the long-lived boxes that are down, one at a time, and re-arm
      them; skips held boxes, and Norm while it sleeps (start §3c).
  launch ... [--apply]
      start one worker box (workers, Launch); a dry run unless --apply:
${LAUNCH_USAGE.replace(/^/gm, '      ')}

A dry run prints one line per action; nothing to do prints nothing.`

const noGitHub: GitHub = {
  readRepo: () => Promise.reject(new Error('not read')),
  addLabels: () => Promise.reject(new Error('no GitHub here')),
  removeLabel: () => Promise.reject(new Error('no GitHub here')),
  comment: () => Promise.reject(new Error('no GitHub here')),
  closeIssue: () => Promise.reject(new Error('no GitHub here')),
}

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
  const deps: LaunchDeps = {
    config: loadConfig(),
    dbx: new CliDiscobox(),
    gh: new FetchGitHub(await token()),
    sys: realSystem(selfId()),
    print: (l) => console.log(l),
    printErr: (l) => console.error(l),
  }
  try {
    if (parsed.next) return await launchNext(deps, parsed.apply)
    return await launch(parsed.args!, deps, { apply: parsed.apply })
  } catch (e) {
    if (e instanceof LaunchUsageError) {
      console.error(`launch: ${e.message}`)
      return 2
    }
    throw e
  }
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === 'launch') return launchCommand(argv.slice(1))
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      apply: { type: 'boolean', default: false },
      only: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  const cmd = positionals[0]
  if (values.help || !cmd) {
    console.log(USAGE)
    return cmd || values.help ? 0 : 2
  }
  const config = loadConfig()
  const dbx = new CliDiscobox()
  const wakes = new FileWakeLog()

  switch (cmd) {
    case 'heartbeat': {
      const only = values.only
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const out = await heartbeat({
        config,
        gh: new FetchGitHub(await token()),
        dbx,
        wakes,
        only,
        apply: values.apply,
      })
      for (const e of out.errors) console.error(e)
      if (!values.apply && out.actions.length > 0)
        console.error('(dry run: --apply acts on the lines above)')
      return out.errors.length > 0 ? 1 : 0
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
      const failures = await executeAll(kept, { gh: noGitHub, dbx, wakes })
      for (const f of failures) console.error(`FAILED ${describe(f.action)}: ${f.error}`)
      return failures.length > 0 ? 1 : 0
    }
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
