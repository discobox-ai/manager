import type { Gate } from '../gates.ts'
import type { Action } from '../plan.ts'
import type { World } from '../world.ts'

/** A heartbeat rule: given one read of the world, the actions it calls for. */
export type Rule = {
  name: string
  /** The docs/gates.md rows it carries out. */
  gates: readonly Gate[]
  run: (w: World) => Action[]
  /**
   * Runs after the other rules, on the world as their label changes will
   * leave it (so a PR labelled in review this run is assigned this run).
   */
  late?: boolean
}
