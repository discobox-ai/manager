// factory refresh-skills [<box>...]: copy this checkout's worker-skills/
// into running boxes, so a long-lived box (merge-gate, merge-queue,
// merge-score, pr-check, Norm) follows the skills as pushed, not as they were
// at its launch (2026-11-25: the merge-queue box ran a 4-day-old skill and
// fed the queue one PR at a time). Was scripts/refresh-skills.
//
// A box installs its skills once, at launch, into ~/.claude/skills (what
// Claude Code reads) and ~/.agents/skills. --apply overwrites both with the
// current files; a dry run says which boxes are behind and by how many
// skills. Neither tells the box. The heartbeat's `skills` rule does all of
// this for the long-lived boxes on its own; this is for a short-job worker
// whose job a skill change is about (workers, long-lived.md: Keeping skills
// current).
//
// Refused: a worker-skills/ with uncommitted changes (push first), and a
// box that isn't running (`discobox exec` and `cp` would start it).
import type { Box, Discobox } from '../discobox.ts'
import { copySkills, localHashes, MD5_IN_BOX, parseMd5sum, staleCount } from '../skills.ts'
import { LONG_LIVED_JOBS, NORM_JOB } from '../world.ts'
import { boxIdOf } from './wake.ts'

export { localHashes, parseMd5sum, staleCount } from '../skills.ts'

const JOBS: readonly string[] = [...LONG_LIVED_JOBS, NORM_JOB]

/** The boxes to refresh: those named, or every running long-lived box. */
export function targets(
  boxes: Box[],
  ids: string[],
): { box?: Box; id: string; refused?: string }[] {
  if (ids.length === 0)
    return boxes
      .filter((b) => b.state === 'running' && JOBS.includes(b.tags.job ?? ''))
      .map((b) => ({ box: b, id: b.id }))
  return ids.map((arg) => {
    const id = boxIdOf(arg)
    const box = boxes.find((b) => b.id === id)
    if (!box) return { id, refused: 'not a box `discobox ls` shows' }
    if (box.state !== 'running')
      return { id, refused: `${box.state}: a copy would start it; start it first, or skip it` }
    return { box, id }
  })
}

export async function refreshSkills(deps: {
  dbx: Discobox
  skillsDir: string
  /** `git status --porcelain worker-skills`: empty when clean. */
  dirty: () => Promise<string>
  ids: string[]
  apply: boolean
  print: (l: string) => void
  printErr: (l: string) => void
}): Promise<number> {
  if ((await deps.dirty()).trim() !== '') {
    deps.printErr('refresh-skills: worker-skills/ has uncommitted changes: push first')
    return 1
  }
  const mine = localHashes(deps.skillsDir)
  let rc = 0
  for (const t of targets(await deps.dbx.list(), deps.ids)) {
    if (!t.box) {
      deps.print(`refused ${t.id}: ${t.refused}`)
      rc = 1
      continue
    }
    try {
      const theirs = parseMd5sum(await deps.dbx.exec(t.id, MD5_IN_BOX))
      const stale = staleCount(mine, theirs)
      const job = t.box.tags.job ?? 'no job'
      if (!deps.apply) {
        deps.print(
          stale === 0
            ? `${t.id} (${job}): current`
            : `${t.id} (${job}): ${stale} skills behind; --apply copies worker-skills/ in`,
        )
        continue
      }
      await copySkills(deps.dbx, t.id, deps.skillsDir)
      deps.print(stale === 0 ? `${t.id}: current` : `${t.id}: updated (${stale} skills changed)`)
    } catch (e) {
      deps.printErr(`FAILED ${t.id}: ${(e as Error).message}`)
      rc = 1
    }
  }
  return rc
}
