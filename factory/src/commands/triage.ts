// factory triage apply <repo> <n>: one issue's triage verdict, applied by
// hand (was scripts/apply-triage). The heartbeat's triage-verdict rule does
// the same on its own; this applies the last verdict whatever label came
// since, for when the owner or the loop says so. A dry run unless --apply.
import type { Config } from '../config.ts'
import type { Discobox } from '../discobox.ts'
import type { GitHub, IssueDetail, IssueReader } from '../github.ts'
import type { Action } from '../plan.ts'
import { carryOut } from '../plan.ts'
import { migrated, verdictActions } from '../rules/triage-verdict.ts'
import type { WakeLog } from '../state.ts'
import { lastVerdict } from '../triage.ts'
import { capacity } from '../world.ts'
import { statusView } from '../status.ts'
import type { ProjectStatus } from '../status.ts'
import { selfId } from '../discobox.ts'

/** `discobox`, `discobox-ai/discobox`: a watched repository's full name. */
export function resolveRepo(c: Config, name: string): string {
  if (name.includes('/')) return name
  const r = c.repos.find((x) => x.name.split('/')[1] === name)
  if (!r) throw new Error(`${name} is not a repository in manager.yaml`)
  return r.name
}

export async function planTriageApply(
  deps: { config: Config; gh: IssueReader; dbx: Discobox },
  repo: string,
  n: number,
): Promise<Action[]> {
  return (await planTriage(deps, repo, n)).actions
}

/** planTriageApply, with the issue it read (its status routes the plan's status change). */
async function planTriage(
  deps: { config: Config; gh: IssueReader; dbx: Discobox },
  repo: string,
  n: number,
): Promise<{ actions: Action[]; detail: IssueDetail }> {
  const [d, boxes] = await Promise.all([deps.gh.readIssue(repo, n), deps.dbx.list()])
  if (d.state !== 'OPEN') throw new Error(`${repo}#${n} is closed`)
  if (d.repoLabels && !migrated(d.repoLabels))
    throw new Error(`${repo} is not migrated (docs/labels.md, Migration): no status labels to set`)
  const v = lastVerdict(d.comments)
  if (!v) throw new Error(`${repo}#${n} has no **Triage:** comment`)
  const actions = verdictActions({
    config: deps.config,
    repo,
    // Its status as the source has it (labels, or the project).
    issue: { ...d, labels: statusView(deps.config, d) },
    verdict: { ...v, editedAt: '' },
    statusAt: '',
    repoLabels: d.repoLabels,
    boxes,
    force: true,
    rule: 'triage apply',
  })
  return { actions, detail: d }
}

export async function triageApply(
  deps: {
    config: Config
    gh: GitHub & IssueReader
    dbx: Discobox
    wakes: WakeLog
    print: (l: string) => void
    printErr: (l: string) => void
    /** Sets project Status, while manager.yaml github.project writes it. */
    projects?: ProjectStatus
  },
  repoName: string,
  n: number,
  apply: boolean,
): Promise<number> {
  const repo = resolveRepo(deps.config, repoName)
  const { actions, detail } = await planTriage(deps, repo, n)
  const boxes = await deps.dbx.list()
  const cap = capacity(boxes, deps.config, selfId())
  const { failures } = await carryOut(actions, {
    guard: { config: deps.config, runningWorkers: cap.workers, runningTriage: cap.triage },
    apply,
    deps: { gh: deps.gh, dbx: deps.dbx, wakes: deps.wakes, projects: deps.projects },
    print: deps.print,
    printErr: deps.printErr,
    find: (r, k) => (r === detail.repo && k === detail.number ? detail : undefined),
  })
  if (actions.length === 0) deps.print(`${repo}#${n}: the verdict is already applied`)
  return failures.length > 0 ? 1 : 0
}
