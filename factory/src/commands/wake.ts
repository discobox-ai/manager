// factory wake <box> <text>: start a box if it sleeps, wait for its
// harness prompt, type one line and Enter (workers, Type into a worker).
// Was scripts/wake. A dry run unless --apply.
//
// Refused, whatever the caller meant (docs/gates.md, the owner's boxes;
// workers, Type into a worker):
// - an owner's box (`adhoc`, `prototype`): only the owner types there;
// - Norm's box: only snapshots are typed into it (`factory norm send`);
// - a box with a dialog open: typing would answer it. Read from the bottom
//   of the live screen for a running box (and `discobox ls`'s blocked
//   agent); for a sleeping one, after its start, before anything is typed;
// - an archived box, and any start the owner's switches forbid (stopped;
//   paused, for a sleeping worker outside pausedExcept).
import type { Config } from '../config.ts'
import type { Box, Discobox, WakeTiming } from '../discobox.ts'
import { screenBottom, screenState, selfId } from '../discobox.ts'
import { sleep } from '../exec.ts'
import { noGitHub } from '../github.ts'
import type { Action } from '../plan.ts'
import { boxRef, carryOut } from '../plan.ts'
import { GATES } from '../gates.ts'
import { MemoryWakeLog } from '../state.ts'
import { capacity, isLive, isLongLived, isUp } from '../world.ts'

/** `sbx_...` or `discobox:///sbx_...`. */
export const boxIdOf = (arg: string): string => arg.replace(/^discobox:\/\/[^/]*\//, '')

/** Codex's input line, `› Ask Codex to do anything` or a line typed there. */
const CODEX_PROMPT = /^\s*› /
/** Claude Code's input line (`❯`, empty or with text) and its footer. */
const CLAUDE_PROMPT = /^\s*❯(\s|$)/
const CLAUDE_FOOTER = /bypass permissions|\? for shortcuts/

export type WakePlan = { action: Action } | { refused: string }

/** The wake, or why not (pure: the box, and its live screen when it runs). */
export function planWake(
  b: Box | undefined,
  id: string,
  line: string,
  screen: string,
  /** Why the live screen couldn't be read, when it couldn't. */
  readError?: string,
): WakePlan {
  if (!b) return { refused: `${id} is not a box \`discobox ls\` shows` }
  if (!isLive(b)) return { refused: `discobox:///${id} is archived` }
  if (line.trim() === '') return { refused: 'nothing to type' }
  const up = isUp(b)
  // A Codex box reports its agent `blocked` while it sits at its plain
  // prompt (2026-12-08, after an interrupted turn): there, Codex's own prompt
  // at the bottom of the screen decides. Any other blocked agent is refused,
  // whatever the screen shows.
  // A blocked agent whose screen couldn't be read: say that, not "a dialog"
  // (2026-12-08: a pool 502 read as an open dialog on two Codex boxes).
  if (isUp(b) && b.agent === 'blocked' && readError !== undefined)
    return {
      refused: `discobox:///${id}: its agent is blocked and its screen couldn't be read (${readError}); nothing typed: try again shortly`,
    }
  const shown = screenState(screen)
  // A harness reports its agent `blocked` while it sits at its own plain
  // prompt: Codex after an interrupted turn, Claude Code just woken from a
  // suspend (2026-12-08). The harness's own input line and footer at the
  // bottom of the live screen, with no dialog, decide.
  const bottom = screenBottom(screen)
  const atOwnPrompt =
    shown === 'prompt' &&
    (bottom.some((l) => CODEX_PROMPT.test(l)) ||
      (bottom.some((l) => CLAUDE_PROMPT.test(l)) && bottom.some((l) => CLAUDE_FOOTER.test(l))))
  if (up && (shown === 'dialog' || (b.agent === 'blocked' && !atOwnPrompt)))
    return {
      refused: `discobox:///${id} has a dialog open: typing would answer it (workers, Type into a worker). Read its screen`,
    }
  return {
    action: {
      kind: 'wakeBox',
      rule: 'wake',
      box: boxRef(b),
      line,
      longLived: isLongLived(b),
      running: up,
      why: up ? 'running: typed at its prompt' : `${b.state}: started, then typed at its prompt`,
      gate: GATES.sleepingEvent,
    },
  }
}

export async function wakeCommand(deps: {
  config: Config
  dbx: Discobox
  boxArg: string
  line: string
  apply: boolean
  print: (l: string) => void
  printErr: (l: string) => void
  timing?: WakeTiming
  settleMs?: number
}): Promise<number> {
  const id = boxIdOf(deps.boxArg)
  const boxes = await deps.dbx.list()
  const b = boxes.find((x) => x.id === id)
  let readError: string | undefined
  const screen =
    b && isUp(b)
      ? await deps.dbx.screen(id).catch((e: Error) => {
          readError = e.message.split('\n')[0]?.slice(0, 200) ?? 'unreadable'
          return ''
        })
      : ''
  const p = planWake(b, id, deps.line, screen, readError)
  if ('refused' in p) {
    deps.print(`refused wake ${deps.boxArg}: ${p.refused}`)
    return 1
  }
  const cap = capacity(boxes, deps.config, selfId())
  const { kept, failures } = await carryOut([p.action], {
    guard: { config: deps.config, runningWorkers: cap.workers, runningTriage: cap.triage },
    apply: deps.apply,
    deps: {
      gh: noGitHub,
      dbx: deps.dbx,
      wakes: new MemoryWakeLog(),
      ...(deps.timing ? { wakeTiming: deps.timing } : {}),
    },
    print: deps.print,
    printErr: deps.printErr,
  })
  if (kept.length === 0) return 1
  if (!deps.apply) return 0
  if (failures.length > 0) return 1
  deps.print(`woke ${id}`)
  // What it did with the line, as scripts/wake showed it.
  await sleep(deps.settleMs ?? 15_000)
  const after = await deps.dbx.screen(id).catch(() => '')
  for (const l of screenBottom(after)
    .filter((l) => l.trim() !== '')
    .slice(-6))
    deps.print(l)
  return 0
}
