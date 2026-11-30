// factory triage apply <repo> <n>: one issue's triage verdict, applied by
// hand (was scripts/apply-triage). The heartbeat's triage-verdict rule does
// the same on its own; this applies the last verdict whatever label came
// since, for when the owner or the loop says so. A dry run unless --apply.
import type { Config } from '../config.ts'
import type { Discobox } from '../discobox.ts'
import type { GitHub, IssueReader } from '../github.ts'
import type { Action } from '../plan.ts'
import { carryOut } from '../plan.ts'
import { migrated, verdictActions } from '../rules/triage-verdict.ts'
import type { WakeLog } from '../state.ts'
import { lastVerdict } from '../triage.ts'
import { capacity } from '../world.ts'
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
  const [d, boxes] = await Promise.all([deps.gh.readIssue(repo, n), deps.dbx.list()])
  if (d.state !== 'OPEN') throw new Error(`${repo}#${n} is closed`)
  if (d.repoLabels && !migrated(d.repoLabels))
    throw new Error(`${repo} is not migrated (docs/labels.md, Migration): no status labels to set`)
  const v = lastVerdict(d.comments)
  if (!v) throw new Error(`${repo}#${n} has no **Triage:** comment`)
  return verdictActions({
    config: deps.config,
    repo,
    issue: d,
    verdict: { ...v, editedAt: '' },
    statusAt: '',
    repoLabels: d.repoLabels,
    boxes,
    force: true,
    rule: 'triage apply',
  })
}

export async function triageApply(
  deps: {
    config: Config
    gh: GitHub & IssueReader
    dbx: Discobox
    wakes: WakeLog
    print: (l: string) => void
    printErr: (l: string) => void
  },
  repoName: string,
  n: number,
  apply: boolean,
): Promise<number> {
  const repo = resolveRepo(deps.config, repoName)
  const actions = await planTriageApply(deps, repo, n)
  const boxes = await deps.dbx.list()
  const cap = capacity(boxes, deps.config, selfId())
  const { failures } = await carryOut(actions, {
    guard: { config: deps.config, runningWorkers: cap.workers, runningTriage: cap.triage },
    apply,
    deps: { gh: deps.gh, dbx: deps.dbx, wakes: deps.wakes },
    print: deps.print,
    printErr: deps.printErr,
  })
  if (actions.length === 0) deps.print(`${repo}#${n}: the verdict is already applied`)
  return failures.length > 0 ? 1 : 0
}
