// The skills in the long-lived boxes, against this checkout's worker-skills/
// (workers, long-lived.md: Keeping skills current). A box installs its
// skills once, at launch, into ~/.claude/skills (what Claude Code reads) and
// ~/.agents/skills; nothing updates them after, so a push to worker-skills/
// reached no long-lived box until someone remembered to copy it in
// (2026-11-25: the merge-queue box ran a 4-day-old skill; 2026-11-30: all of
// them 20 skills behind). The heartbeat's `skills` rule compares instead.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Box, Discobox } from './discobox.ts'
import { run } from './exec.ts'
import { isLongLived } from './world.ts'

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

export const MD5_IN_BOX = [
  'sh',
  '-c',
  'cd ~/.claude/skills 2>/dev/null && md5sum */SKILL.md 2>/dev/null; true',
]

/** The two places a box reads its skills from. */
export const SKILL_DIRS = ['.claude/skills', '.agents/skills'] as const

/** Copies every entry of worker-skills/ into both of the box's skill folders. */
export async function copySkills(dbx: Discobox, id: string, dir: string): Promise<void> {
  const entries = readdirSync(dir)
    .sort()
    .map((n) => join(dir, n))
  for (const d of SKILL_DIRS) await dbx.cp(entries, `${id}:${d}/`, { recursive: true })
}

/** What the heartbeat read: ours, and each running long-lived box's. */
export type SkillsView = {
  /** Set when this checkout's worker-skills/ isn't what main has: copy nothing. */
  blocked?: string
  local: Map<string, string>
  /** Box id → its hashes. */
  boxes: Map<string, Map<string, string>>
  /** Box id → why its hashes weren't read. */
  unread: Map<string, string>
}

/**
 * Reads the view. Only running boxes: `discobox exec` would start a
 * stopped one. `checkout` answers why worker-skills/ may not be copied
 * (uncommitted, or not what origin/main has), or nothing.
 */
export async function readSkills(opts: {
  dbx: Discobox
  boxes: Box[]
  dir: string
  checkout: () => Promise<string | undefined>
}): Promise<SkillsView> {
  const view: SkillsView = {
    blocked: await opts.checkout(),
    local: localHashes(opts.dir),
    boxes: new Map(),
    unread: new Map(),
  }
  await Promise.all(
    opts.boxes
      .filter((b) => b.state === 'running' && isLongLived(b))
      .map(async (b) => {
        try {
          view.boxes.set(b.id, parseMd5sum(await opts.dbx.exec(b.id, MD5_IN_BOX)))
        } catch (e) {
          view.unread.set(b.id, (e as Error).message)
        }
      }),
  )
  return view
}

/**
 * Why this checkout's worker-skills/ may not be copied into a box, or
 * undefined when it may: it must be exactly what origin/main has (as of the
 * last fetch, which every push to main updates), with nothing uncommitted.
 */
export async function checkoutBlocks(root: string): Promise<string | undefined> {
  const git = (args: string[]) => run(['git', ...args], { cwd: root, timeoutMs: 30_000 })
  const st = await git(['status', '--porcelain', '--', 'worker-skills'])
  if (st.code !== 0) return `git status failed: ${st.stderr.trim()}`
  if (st.stdout.trim() !== '') return 'worker-skills/ has uncommitted changes: push first'
  const diff = await git(['diff', '--quiet', 'origin/main', '--', 'worker-skills'])
  if (diff.code === 1)
    return "this checkout's worker-skills/ isn't origin/main's: pull or push first"
  if (diff.code !== 0) return `git diff origin/main failed: ${diff.stderr.trim()}`
  return undefined
}
