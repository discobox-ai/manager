// factory labels [--all | <repo>...]: create the manager's label set
// (src/labels.ts; docs/labels.md) in repositories, or bring an existing
// label's color and description in line. Was scripts/create-labels.
//
// Run it as the owner (GH_TOKEN=$(gh auth token)): the bot has Triage on
// product repositories, and creating labels needs Write. It only creates
// and updates the labels in src/labels.ts. It never deletes a label or
// changes an issue's labels; moving issues onto them is the migrate-labels
// worker's job. Safe to run again. A dry run unless --apply.
import type { Config } from '../config.ts'
import type { LabelAdmin, RepoLabel } from '../github.ts'
import type { LabelSpec } from '../labels.ts'
import { LABELS } from '../labels.ts'

export type LabelChange = { repo: string; op: 'create' | 'update'; label: LabelSpec }

/** What a repository's labels need to match the set (pure). */
export function labelChanges(
  repo: string,
  existing: RepoLabel[],
  want: readonly LabelSpec[] = LABELS,
): { changes: LabelChange[]; same: number } {
  const changes: LabelChange[] = []
  let same = 0
  for (const l of want) {
    const have = existing.find((e) => e.name === l.name)
    const color = l.color.toLowerCase()
    if (!have) changes.push({ repo, op: 'create', label: { ...l, color } })
    else if (have.color.toLowerCase() !== color || have.description !== l.description)
      changes.push({ repo, op: 'update', label: { ...l, color } })
    else same++
  }
  return { changes, same }
}

export function labelRepos(c: Config, args: string[], all: boolean): string[] {
  const named = args.map((a) => {
    if (a.includes('/')) return a
    const r = c.repos.find((x) => x.name.split('/')[1] === a)
    if (!r) throw new Error(`${a} is not a repository in manager.yaml: give it as owner/name`)
    return r.name
  })
  return [...new Set([...(all ? c.repos.map((r) => r.name) : []), ...named])]
}

export async function syncLabels(deps: {
  gh: LabelAdmin
  repos: string[]
  apply: boolean
  print: (l: string) => void
  printErr: (l: string) => void
}): Promise<number> {
  let rc = 0
  for (const repo of deps.repos) {
    try {
      const { changes, same } = labelChanges(repo, await deps.gh.listLabels(repo))
      let created = 0
      let updated = 0
      for (const c of changes) {
        deps.print(`${repo}  ${c.op}  ${c.label.name}`)
        if (deps.apply) {
          if (c.op === 'create') await deps.gh.createLabel(repo, c.label)
          else await deps.gh.updateLabel(repo, c.label)
        }
        if (c.op === 'create') created++
        else updated++
      }
      deps.print(
        `${repo}: ${created} created, ${updated} updated, ${same} already right${deps.apply ? '' : ' (dry run: nothing changed)'}`,
      )
    } catch (e) {
      deps.printErr(`${repo}: failed: ${(e as Error).message}`)
      rc = 1
    }
  }
  return rc
}
