// project-sync: every open issue and PR in a watched repository is in the
// Factory project, with its Status (owner, 2026-12-16; docs/labels.md,
// Status in the Factory project). Only while manager.yaml github.project
// writes the project:
//
// - dual (statusWrite, labels the truth): an item missing from the project
//   is added with the Status its labels say (New for none), and one whose
//   Status differs from its labels is set back to them (a label a person
//   put on by hand changes no project Status by itself).
// - project (statusSource project): an item missing from the project is
//   added as New, whatever its labels say (co-owner, 2026-12-19: status
//   labels are never read in project mode), so triage picks it up; the
//   project is the truth for every item in it.
//
// At most BATCH a run; `scripts/factory project-sync` does every item at
// once (the migration).
import { GATES } from '../gates.ts'
import type { Action, LabelTarget } from '../plan.ts'
import { prTarget } from '../plan.ts'
import { NEW, projectStatusFor, statusMode, statusesIn } from '../status.ts'
import type { StatusItem } from '../status.ts'
import type { World } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'project-sync'
const gate = GATES.projectStatus
/** At most this many a heartbeat: the migration is `factory project-sync`'s. */
export const BATCH = 25

/** The setStatus actions that bring the project in line with the world's open items. */
export function syncActions(w: World, opts: { rule?: string; limit?: number } = {}): Action[] {
  const mode = statusMode(w.config)
  if (mode === 'labels') return []
  const out: Action[] = []
  const limit = opts.limit ?? Infinity
  const one = (item: StatusItem & { nodeId?: string }, target: LabelTarget) => {
    // Not read from the project (its fields weren't asked for): nothing known.
    if (item.nodeId === undefined) return
    const missing = item.projectItemId === undefined
    const want = mode === 'project' && missing ? NEW : projectStatusFor(statusesIn('labels', item))
    const shown = item.projectStatus || NEW
    if (!missing && (mode === 'project' || shown === want)) return
    out.push({
      kind: 'setStatus',
      rule: opts.rule ?? RULE,
      target,
      status: want,
      ...(item.projectItemId ? { itemId: item.projectItemId } : {}),
      contentId: item.nodeId,
      why: missing
        ? `not in the project: ${mode === 'project' ? 'added as New' : want === NEW ? 'no status label' : 'its labels'}`
        : `the project shows ${JSON.stringify(shown)}, its labels ${JSON.stringify(want)}`,
      gate,
    })
  }
  for (const repo of w.repos.values()) {
    for (const i of repo.issues) one(i, { type: 'issue', repo: repo.name, number: i.number })
    for (const p of repo.prs) one(p, prTarget(p))
  }
  return out.slice(0, limit)
}

export const projectSync: Rule = {
  name: RULE,
  gates: [gate],
  run: (w) => syncActions(w, { limit: BATCH }),
}
