// factory project-sync [--apply]: the Factory project brought in line with
// GitHub at once (owner, 2026-12-16; docs/labels.md, Status in the Factory
// project). The migration, and a sweep to run any time after:
//
// - every open issue and PR in a watched repository missing from the
//   project is added, with the Status its labels say (New for none);
// - while labels are the truth (statusWrite), one whose Status differs
//   from its labels is set back to them;
// - every item whose issue or PR is closed or merged and isn't Done is set
//   Done (no project workflow does it).
//
// The heartbeat's project-sync rule does the first two, a batch a run. A dry
// run prints the same lines with the project off; --apply needs
// github.project.statusWrite (or statusSource project).
import type { Config } from '../config.ts'
import type { Discobox } from '../discobox.ts'
import type { GitHub } from '../github.ts'
import type { Action } from '../plan.ts'
import { carryOut, describe } from '../plan.ts'
import { syncActions } from '../rules/project-sync.ts'
import type { WakeLog } from '../state.ts'
import type { ProjectItemsReader, ProjectWriter } from '../status.ts'
import { DONE, ProjectStatus, statusMode } from '../status.ts'
import { GATES } from '../gates.ts'
import { readWorld } from '../world.ts'

const RULE = 'project-sync'

/**
 * The config a sync computes with: as it is, or with statusWrite on when
 * the project is off, so a dry run shows what turning it on would do.
 */
export function syncConfig(c: Config): Config {
  const p = c.github.project
  if (!p || statusMode(c) !== 'labels') return c
  return { ...c, github: { ...c.github, project: { ...p, statusWrite: true } } }
}

/** Every closed or merged item that isn't Done yet, in the watched repositories. */
export function doneActions(
  items: Awaited<ReturnType<ProjectItemsReader['listProjectItems']>>,
  repos: string[],
): Action[] {
  return items
    .filter((i) => i.state !== 'OPEN' && i.status !== DONE && repos.includes(i.repo))
    .map((i) => ({
      kind: 'setStatus' as const,
      rule: RULE,
      // Not an open PR: printed as an item, and the guard's open-PR check doesn't apply.
      target: { type: 'issue' as const, repo: i.repo, number: i.number },
      status: DONE,
      itemId: i.id,
      why: `${i.state.toLowerCase()}, shown ${JSON.stringify(i.status || 'no Status')}`,
      gate: GATES.projectStatus,
    }))
}

export async function projectSync(opts: {
  config: Config
  /** Built with the project's fields read (FetchGitHub's projectRead for syncConfig). */
  gh: GitHub & ProjectWriter & ProjectItemsReader
  dbx: Discobox
  wakes: WakeLog
  apply: boolean
  print: (l: string) => void
  printErr: (l: string) => void
}): Promise<number> {
  const p = opts.config.github.project
  if (!p) {
    opts.printErr('project-sync: manager.yaml has no github.project')
    return 2
  }
  const config = syncConfig(opts.config)
  const w = await readWorld({ config, gh: opts.gh, dbx: opts.dbx, wakes: opts.wakes })
  const errors = [...w.unread].map(([repo, err]) => `${repo}: not read: ${err}`)
  for (const r of w.repos.values()) for (const t of r.truncated) errors.push(`${r.name}: ${t}`)
  const actions = syncActions(w, { rule: RULE })
  try {
    const items = await opts.gh.listProjectItems(p.owner, p.number)
    actions.push(
      ...doneActions(
        items,
        config.repos.map((r) => r.name),
      ),
    )
  } catch (e) {
    errors.push(`project ${p.owner}#${p.number}: items not read: ${(e as Error).message}`)
  }
  if (opts.apply && statusMode(opts.config) === 'labels') {
    for (const a of actions) opts.print(describe(a))
    errors.push(
      'not applied: github.project.statusWrite is false; turn it on first (docs/labels.md, Status in the Factory project)',
    )
  } else {
    // The gates guard and the dry run, as every command's plan.
    const { failures } = await carryOut(actions, {
      guard: { config, runningWorkers: 0, runningTriage: 0 },
      apply: opts.apply,
      deps: {
        gh: opts.gh,
        dbx: opts.dbx,
        wakes: opts.wakes,
        projects: new ProjectStatus(opts.gh, p),
      },
      print: opts.print,
      printErr: opts.printErr,
    })
    if (failures.length > 0) errors.push(`${failures.length} failed (the FAILED lines above)`)
  }
  for (const e of errors) opts.printErr(e)
  return errors.length > 0 ? 1 : 0
}
