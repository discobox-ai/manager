// factory refresh-skills [<box>...]: copy this checkout's worker-skills/
// into running boxes, so a long-lived box (merge-gate, merge-queue,
// merge-score, pr-check, Norm) follows the skills as pushed, not as they were
// at its launch (2026-11-25: the merge-queue box ran a 4-day-old skill and
// fed the queue one PR at a time). Was scripts/refresh-skills.
//
// A box installs its skills once, at launch, into ~/.claude/skills (what
// Claude Code reads) and ~/.agents/skills. --apply overwrites both with the
// current files; a dry run says which boxes are behind and by how many
// skills. Neither tells the box: type it "re-read your skills" afterwards
// (workers, long-lived.md: Keeping skills current).
//
// Refused: a worker-skills/ with uncommitted changes (push first), and a
// box that isn't running (`discobox exec` and `cp` would start it).
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Box, Discobox } from '../discobox.ts'
import { LONG_LIVED_JOBS, NORM_JOB } from '../world.ts'
import { boxIdOf } from './wake.ts'

const JOBS: readonly string[] = [...LONG_LIVED_JOBS, NORM_JOB]

/** Each worker skill's SKILL.md md5, by skill name (`merge-gate/SKILL.md`). */
export function localHashes(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const name of readdirSync(dir).sort()) {
    const f = join(dir, name, 'SKILL.md')
    try {
      out.set(`${name}/SKILL.md`, createHash('md5').update(readFileSync(f)).digest('hex'))
    } catch {
      // Not a skill directory.
    }
  }
  return out
}

/** What `md5sum` prints for the box's SKILL.md files: hash, two spaces, path. */
export function parseMd5sum(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of text.replace(/\r/g, '').matchAll(/^([0-9a-f]{32})\s+\*?(\S+)$/gm))
    out.set(m[2]!, m[1]!)
  return out
}

/** How many of our skills differ in the box (missing counts). */
export const staleCount = (mine: Map<string, string>, theirs: Map<string, string>): number =>
  [...mine].filter(([k, v]) => theirs.get(k) !== v).length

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
  const entries = readdirSync(deps.skillsDir)
    .sort()
    .map((n) => join(deps.skillsDir, n))
  let rc = 0
  for (const t of targets(await deps.dbx.list(), deps.ids)) {
    if (!t.box) {
      deps.print(`refused ${t.id}: ${t.refused}`)
      rc = 1
      continue
    }
    try {
      const theirs = parseMd5sum(
        await deps.dbx.exec(t.id, [
          'sh',
          '-c',
          'cd ~/.claude/skills 2>/dev/null && md5sum */SKILL.md 2>/dev/null; true',
        ]),
      )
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
      for (const d of ['.claude/skills', '.agents/skills'])
        await deps.dbx.cp(entries, `${t.id}:${d}/`, { recursive: true })
      deps.print(stale === 0 ? `${t.id}: current` : `${t.id}: updated (${stale} skills changed)`)
    } catch (e) {
      deps.printErr(`FAILED ${t.id}: ${(e as Error).message}`)
      rc = 1
    }
  }
  return rc
}
