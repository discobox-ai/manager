import type { Gate } from '../gates.ts'
import type { Action } from '../plan.ts'
import type { World } from '../world.ts'

/** A heartbeat rule: given one read of the world, the actions it calls for. */
export type Rule = {
  name: string
  /** The docs/gates.md rows it carries out. */
  gates: readonly Gate[]
  run: (w: World) => Action[]
}
