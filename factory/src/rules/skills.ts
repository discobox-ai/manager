// skills: every running long-lived box follows the skills on main
// (workers, long-lived.md: Keeping skills current). A box installs its
// skills once, at launch; this compares each running long-lived box's
// SKILL.md files with this checkout's worker-skills/ and, for a box that
// differs, copies them in and types it one line to re-read them. Until
// 2026-11-30 this was a step to remember after each push, and the boxes
// fell 20 skills behind.
//
// Norm's skills are copied too, with nothing typed (only snapshots are
// typed into it); it follows them from its next start. A box not running is
// left to `longlived`, whose start copies them in before the re-arm line.
// A checkout whose worker-skills/ isn't what origin/main has copies nothing:
// a `check`, push first.
import { GATES } from '../gates.ts'
import type { Action } from '../plan.ts'
import { boxRef } from '../plan.ts'
import { staleCount } from '../skills.ts'
import type { World } from '../world.ts'
import { NORM_JOB } from '../world.ts'
import type { Rule } from './rule.ts'

const RULE = 'skills'

/** A long-lived box's skill folder is named for its job tag. */
export const skillsLine = (job: string): string =>
  `Your skills were updated on main: re-read ~/.claude/skills/${job}/SKILL.md and ~/.claude/skills/worker/SKILL.md now, re-arm anything they changed about your watches, and follow them from now on.`

export const skills: Rule = {
  name: RULE,
  gates: [GATES.skills],
  run: (w: World): Action[] => {
    const v = w.skills
    // Stopped: nothing is copied (a copy into a stopped box starts it).
    if (!v || w.config.workers.stopped) return []
    const out: Action[] = []
    const behind: Action[] = []
    for (const b of w.boxes) {
      const theirs = v.boxes.get(b.id)
      if (!theirs) continue
      const n = staleCount(v.local, theirs)
      if (n === 0) continue
      const norm = b.tags.job === NORM_JOB
      behind.push({
        kind: 'refreshSkills',
        rule: RULE,
        box: boxRef(b),
        behind: n,
        ...(norm ? {} : { line: skillsLine(b.tags.job ?? '') }),
        why: `${n} of its skills differ from worker-skills/`,
        gate: GATES.skills,
      })
    }
    if (v.blocked && behind.length > 0) {
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: 'worker-skills/',
        what: `${behind.length} long-lived boxes are behind, but ${v.blocked}`,
        why: 'nothing copied',
        gate: GATES.skills,
      })
      return out
    }
    for (const [id, err] of v.unread)
      out.push({
        kind: 'flag',
        rule: RULE,
        subject: `discobox:///${id}`,
        what: `its skills could not be read: ${err}`,
        why: 'not compared',
        gate: GATES.skills,
      })
    return [...behind, ...out]
  },
}
