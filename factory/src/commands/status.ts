// factory status: what is down that should be up (start §3a). Read-only:
// the host, the two sessions, the long-lived boxes, workers stopped
// mid-job, parked boxes, boxes of ours with no tags, and the credentials.
import { statfsSync } from 'node:fs'
import { availableParallelism, loadavg } from 'node:os'
import type { Config } from '../config.ts'
import { QueueFile } from '../queue.ts'
import type { Box } from '../discobox.ts'
import { run } from '../exec.ts'
import { normAsleep } from '../rules/longlived.ts'
import { LONG_LIVED_JOBS, NORM_JOB, OWNER_JOBS, isLive, isUp } from '../world.ts'

export type Host = {
  load: number[]
  cpus: number
  freeGiB: number
  /** `claude agents --json`, or undefined when it can't be read. */
  agents: { name?: string; state?: string; status?: string }[] | undefined
  queueOpen: number | undefined
  credentials: string[]
}

export async function readHost(): Promise<Host> {
  const fs = statfsSync('/')
  const agents = await run(['claude', 'agents', '--json'], { timeoutMs: 30_000 }).catch(
    () => undefined,
  )
  let queueOpen: number | undefined
  try {
    queueOpen = new QueueFile().read().filter((e) => e.status === 'open').length
  } catch {
    queueOpen = undefined
  }
  const creds = await run(['discobox-access', 'list'], { timeoutMs: 30_000 }).catch(() => undefined)
  let parsed: Host['agents']
  try {
    parsed = agents && agents.code === 0 ? (JSON.parse(agents.stdout) as Host['agents']) : undefined
  } catch {
    parsed = undefined
  }
  return {
    load: loadavg(),
    cpus: availableParallelism(),
    freeGiB: Math.floor((fs.bavail * fs.bsize) / 2 ** 30),
    agents: parsed,
    queueOpen,
    credentials: (creds?.stdout ?? '')
      .split('\n')
      .filter((l) => /github-bot|archil|boxd|expires/.test(l))
      .slice(0, 6),
  }
}

const short = (repo: string | undefined): string => (repo ?? '').split('/').pop() ?? ''
const INFRA = [...LONG_LIVED_JOBS, NORM_JOB] as readonly string[]

export function statusReport(opts: {
  config: Config
  boxes: Box[]
  host: Host
  self: string
  parked: Set<string>
  now: Date
}): string[] {
  const { config: c, boxes, host, self, parked, now } = opts
  const out: string[] = []
  out.push('== host')
  out.push(
    `load: ${host.load.map((l) => l.toFixed(2)).join(' ')} (${host.cpus} CPUs, limit ${c.disk.maxLoad})  disk free: ${host.freeGiB}G (floor ${c.disk.minFreeGiB}G)`,
  )
  out.push(
    `paused: ${c.workers.paused}  except: [${c.workers.pausedExcept.join(',')}]  stopped: ${c.workers.stopped}`,
  )

  out.push('== sessions')
  if (!host.agents) out.push('claude agents --json: unreadable')
  else {
    for (const a of host.agents.filter(
      (a) => a.name === 'manager-loop' || a.name === 'manager-chat' || a.name === 'manager-slack',
    )) {
      out.push(`${a.name} ${a.state ?? a.status ?? ''}`)
    }
    if (!host.agents.some((a) => a.name === 'manager-loop'))
      out.push('manager-loop: NOT RUNNING: relaunch it (start §4)')
    if (!host.agents.some((a) => a.name === 'manager-slack'))
      out.push('manager-slack: NOT RUNNING: relaunch it (start §4b)')
  }

  out.push('== long-lived boxes (should be running)')
  for (const b of boxes.filter((b) => INFRA.includes(b.tags.job ?? '') && isLive(b))) {
    const head = `${b.id} ${b.tags.job} ${short(b.tags.repo)}`
    if ('held' in b.tags)
      out.push(`held   ${head} (off on purpose; start only when the owner says)`)
    else if (isUp(b)) out.push(`ok     ${head} ${b.state}`)
    else {
      out.push(`DOWN   ${head} ${b.state}`)
      if (b.tags.job === NORM_JOB && normAsleep(now))
        out.push('       (Norm: asleep until 16:00 UTC; not started)')
    }
  }

  out.push(
    '== workers that were working (stopped or suspended, no ready/needs-input/blocked tag, not parked)',
  )
  for (const b of boxes) {
    const job = b.tags.job
    if (!job || INFRA.includes(job) || (OWNER_JOBS as readonly string[]).includes(job)) continue
    if (b.state !== 'stopped' && b.state !== 'suspended') continue
    if (['ready', 'needs-input', 'blocked'].some((t) => t in b.tags) || parked.has(b.id)) continue
    out.push(
      `${b.id} ${job} ${short(b.tags.repo)}#${b.tags.issue ?? ''} pr=${b.tags.pr ?? '-'} ${b.state}`,
    )
  }

  out.push('== parked boxes that are RUNNING (a pause is on; stop them: discobox stop <id>)')
  for (const b of boxes.filter((b) => parked.has(b.id) && isUp(b))) {
    out.push(`RUNNING ${b.id} ${b.tags.job ?? '-'} #${b.tags.issue ?? ''}`)
  }

  out.push('== boxes of ours with no tags (a launch died half way): tag or archive')
  for (const b of boxes) {
    if (!isLive(b) || b.createdBy !== self || Object.keys(b.tags).length > 0) continue
    out.push(`${b.id} ${b.state} created ${b.createdAt.slice(0, 16)} ${b.name}`)
  }

  out.push('== parked on purpose')
  if (parked.size > 0)
    out.push(`paused-boxes.json: ${parked.size} boxes (start only when the owner says)`)
  out.push(`open to-do entries: ${host.queueOpen ?? '?'}`)

  out.push('== credentials')
  out.push(...host.credentials)
  return out
}
