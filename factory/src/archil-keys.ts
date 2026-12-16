// Provider keys for workers, approved without the owner (owner, 2026-12-09:
// "can we auto approve archil key requests for workers in discobox-ai/vm";
// widened 2026-12-11: "so daytona, boxd, boat, or archil. all of those are
// ok to approve"). A worker changing a sandbox provider's driver needs a
// live run against that provider for its Process check; it gets the
// manager's own delegated secret for the provider (a test account, never the
// live pool's), on the routes it asked for, which must all be the
// provider's own hosts. Use only: a delegate part, a raw value or a host
// outside the provider still goes to the owner, and so does a provider the
// manager holds no delegable secret for (it says so, once a run).
import type { Box } from './discobox.ts'
import { OWNER_JOBS, isLive } from './world.ts'

/** The repositories whose workers get provider keys this way. */
export const PROVIDER_REPOS = ['discobox-ai/vm', 'discobox-ai/discobox'] as const

export type Provider = {
  name: string
  /** The variable a request for this provider's key names. */
  env: string
  /** Other names the provider's tooling reads the same key under. */
  aliases?: readonly string[]
  /** Is this one of the provider's own hosts? */
  host: (h: string) => boolean
}

const under = (domain: string) => (h: string) =>
  h === domain || h.endsWith(`.${domain}`) || h === `*.${domain}`

export const PROVIDERS: readonly Provider[] = [
  { name: 'archil', env: 'ARCHIL_API_KEY', host: under('archil.com') },
  // disco-vm's e2e and Taskfile read BOXD_TOKEN (2026-12-16: vm#354's
  // request named it and was left for a hand approval).
  { name: 'boxd', env: 'BOXD_API_KEY', aliases: ['BOXD_TOKEN'], host: under('boxd.sh') },
  {
    name: 'daytona',
    env: 'DAYTONA_API_KEY',
    host: (h) => under('daytona.com')(h) || under('daytona.io')(h),
  },
  { name: 'boat', env: 'BOAT_API_KEY', host: under('boat.dev') },
]

/** Kept for the heartbeat's older name: the Archil secret it delegates. */
export const ARCHIL_SECRET = 'archil-2'
export const ARCHIL_REPO = 'discobox-ai/vm'

export type SecretRequest = {
  id: string
  name: string
  envName?: string
  status: string
  sandboxId: string
  use?: { routes?: { hosts?: string[] }[] } | null
  delegate?: unknown
  justification?: string
}

/** The provider a request asks a key for, by its variable (never a raw one). */
export const providerOf = (r: SecretRequest): Provider | undefined =>
  PROVIDERS.find((p) => r.envName === p.env || (p.aliases ?? []).includes(r.envName ?? ''))

/**
 * Whether a request's reason says it needs the raw value now. A sentence
 * that only says it may ask later ("If the run fails with the stand-in, I
 * will ask for the raw value") doesn't count (2026-12-16: #2536's use-only
 * boxd and archil requests were refused for that sentence).
 */
export function needsRaw(justification: string): boolean {
  return justification
    .split(/(?<=[.!?;])\s+|\n+/)
    .some(
      (s) =>
        /\braw\b/i.test(s) &&
        !/^\s*(if|should|in case|unless)\b/i.test(s) &&
        !/\bif\b[^.]*\bfails?\b/i.test(s),
    )
}

/** Why a request isn't one to approve here, or undefined when it is. */
export function providerRefusal(r: SecretRequest, boxes: Box[]): string | undefined {
  if (r.status !== 'pending') return 'not pending'
  const p = providerOf(r)
  if (!p) return 'not a provider key'
  if (r.delegate) return 'asks to delegate it'
  // A request can't ask for the raw value (only the approver chooses it), so
  // one whose reason says it needs it is left for the owner, who alone
  // grants raw (2026-12-11: #2240's was answered with a stand-in it can't use).
  if (needsRaw(r.justification ?? '')) return 'says it needs the raw value'
  const hosts = (r.use?.routes ?? []).flatMap((x) => x.hosts ?? [])
  if (hosts.length === 0 || !hosts.every(p.host)) return `a route outside ${p.name}`
  const box = boxes.find((b) => b.id === r.sandboxId)
  if (!box || !isLive(box)) return 'its box is gone'
  if (!(PROVIDER_REPOS as readonly string[]).includes(box.tags.repo ?? ''))
    return `its box works on ${box.tags.repo ?? 'no repository'}`
  const job = box.tags.job
  if (!job || (OWNER_JOBS as readonly string[]).includes(job)) return 'not a worker'
  return undefined
}

/** The old name: an Archil request is a provider request like the others. */
export const archilRefusal = providerRefusal

/**
 * The delegable secrets `discobox-access list` shows, by name, with their
 * hosts: lines like `archil-2 (delegate: give it to … → *.archil.com) […]`.
 */
export function parseDelegable(list: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const m of list.matchAll(/^(\S+) \(delegate:[^→\n]*→ ([^)]*)\)/gm))
    out.set(
      m[1]!,
      m[2]!
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean),
    )
  return out
}

/** The delegable secret to answer a provider with: every host its own. */
export function secretFor(p: Provider, delegable: Map<string, string[]>): string | undefined {
  for (const [name, hosts] of delegable) if (hosts.length > 0 && hosts.every(p.host)) return name
  return undefined
}
