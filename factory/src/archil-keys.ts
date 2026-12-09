// Archil keys for discobox-ai/vm workers, approved without the owner (owner,
// 2026-12-09: "can we auto approve archil key requests for workers in
// discobox-ai/vm"). A vm worker changing the archil driver needs a live run
// against Archil for its Process check; it gets the manager's own delegated
// Archil secret (ARCHIL_SECRET, a test account, not the live pool's), on the
// routes it asked for, which the delegation keeps within *.archil.com.
// Anything else (another repository, a delegate part, a host outside Archil)
// still goes to the owner.
import type { Box } from './discobox.ts'
import { OWNER_JOBS, isLive } from './world.ts'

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
}

const archilHost = (h: string): boolean => h === 'archil.com' || h.endsWith('.archil.com')

/** Why a request isn't one to approve here, or undefined when it is. */
export function archilRefusal(r: SecretRequest, boxes: Box[]): string | undefined {
  if (r.status !== 'pending') return 'not pending'
  if (r.envName !== 'ARCHIL_API_KEY' && !r.name.startsWith('archil')) return 'not an Archil key'
  if (r.delegate) return 'asks to delegate it'
  const hosts = (r.use?.routes ?? []).flatMap((x) => x.hosts ?? [])
  if (hosts.length === 0 || !hosts.every(archilHost)) return 'a route outside Archil'
  const box = boxes.find((b) => b.id === r.sandboxId)
  if (!box || !isLive(box)) return 'its box is gone'
  if (box.tags.repo !== ARCHIL_REPO) return `its box works on ${box.tags.repo ?? 'no repository'}`
  const job = box.tags.job
  if (!job || (OWNER_JOBS as readonly string[]).includes(job)) return 'not a worker'
  return undefined
}
