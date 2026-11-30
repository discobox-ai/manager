---
name: recover
description: Bring the manager back after the host restarted or something crashed, without a /stop: relaunch the loop, start the long-lived boxes and have them re-arm their watches, wake the workers that were mid-job, re-check monitors, crons and credentials. Use when the owner says "the host restarted", "everything is down", "restart the manager", or when boxes are found stopped that nobody stopped.
---

# Recover after a restart

`stop` / `resume` is the owner's switch. **This is for the other case**: the
host rebooted, the server restarted, or a box was found down that nobody
stopped (2026-11-20: a host restart stopped every box, and the long-lived
boxes came back with no watches). Nothing is lost, because state lives in
GitHub, box tags, the event queue and `scripts/queue` (`docs/state.md`): it
needs starting, then re-arming.

Run in `manager-chat`; it hands the loop its part. Never purge anything,
never touch the owner's own boxes (adhoc, prototype) except to tell the
owner they're down, and keep any pause the owner set (`workers.paused`,
`pausedExcept`, `stopped-for-archil.json`): a restart doesn't lift it.

## 1. Look: `scripts/recover`

It prints the host (load, disk, the pause flags), whether `manager-loop`
and `manager-chat` are up, which long-lived boxes are down, the workers that
were mid-job and stopped, what's parked on purpose, the open to-do count,
and the credentials. Read it before starting anything.

## 2. Host first

Load at or below `disk.maxLoad` and free disk at or above `disk.minFreeGiB`
(exactly the floor is fine). If not, start only the long-lived boxes (§4)
here; new workers go to `workers.overflowPool` (`scripts/launch` does that).
Say why. A server that isn't answering (`discobox ls` fails) is a different
problem: tell the owner.

**The manager box's CLI older than the server** (2026-11-23: a redeploy
left `discobox ls` failing with "unexpected field startedFrom", which broke
`scripts/launch`, `stuck-drafts` and `table slots`): install the matching
main build with `curl -fsSL https://main.discobox.ai | sh`. It goes to
`~/.local/bin`, first on PATH. Keep the old binary as a `.bak`, and check
`discobox version --client` against the server's build. When the server is
a dev build ahead of every published one (2026-11-25: "unexpected field
powerDown" with the newest main build), build the client from the server's
commit: clone discobox-ai/discobox at that sha, `go tool task build:cli`
(about ten minutes under load), and install `build/discobox` over
`~/.local/bin/discobox`, keeping a `.bak`.

## 3. The loop

`manager-loop` not running: relaunch it (`start` §4). It rebuilds the table,
re-enables its monitors and stream, and re-creates its crons (`start-loop`
§1 and §5). Tell it by SendMessage that this is a recovery at <time>, so it
re-checks every monitor (`discobox-monitor status`), runs `scripts/queue
list`, and doesn't assume any event arrived while down.

## 4. The long-lived boxes, one at a time

`scripts/recover --start` starts the long-lived boxes that are down
(`workers`, `long-lived.md`), five seconds apart. Each has lost its watches,
monitors and background processes, so type this line into **every** one
once it's up:

> The host restarted. Your monitors, watches and background processes are
> gone: re-arm everything your skill says (§ Watch / § Watching), rescan,
> and carry on. Don't redo anything already done.

- **Check each one is processing, not just started.** A box can be running
  and idle at its prompt. The proof is a scrollback capture (`discobox
  capture`) showing a tool call or thinking after your line.
- **Merge gate, merge bot:** re-ask no credential unless it lapsed
  (`discobox-access list`). A "Login expired" prompt gets `continue`
  (`workers`, Mechanical prompts).
- **Norm:** it re-arms its stream script, mentions monitor and snapshot
  clock from its skill, and checks whether it should be asleep (01:00–16:00
  UTC).
- **A banner "Remote Control failed / Claude.ai login rejected"** concerns
  only the claude.ai link, not the agent. Ignore it.

## 5. Workers that were mid-job

`scripts/recover` lists stopped or suspended workers with no
`ready`/`needs-input`/`blocked` tag: they were working. Start them one at a
time within `workers.max`, newest PR first, and type: `The host restarted
mid-job; read your PR/issue state and carry on.`

- Skip the ones the owner's pause covers (`stopped-for-archil.json`, issues
  outside `pausedExcept`): record them in `scripts/queue` instead.
- **A restart can start parked boxes by themselves** (2026-11-20: about ten
  came back at once and the load hit 114). `scripts/recover` prints "parked
  boxes that are RUNNING": `discobox stop` each.
- Boxes tagged `ready`, `needs-input` or `blocked` were waiting anyway:
  leave them asleep.

## 6. The manager's own side

- `discobox-monitor status`: every watch instance enabled, the `workers`
  monitor running (`watch`), and the stream up with its safety-net cron
  (`CronList`).
- The other crons: the 15-minute Norm snapshot, the hourly main-install.
- `scripts/pr-review-labels --apply`, `scripts/stuck-drafts`,
  `scripts/stale-in-progress`, `scripts/table sync`. **While a pause is on,
  run `scripts/stuck-drafts` without `--wake`** (`--wake` restarted a paused
  box on 2026-11-20): read its list and wake only the boxes for issues in
  `pausedExcept`.
- **Boxes with no tags:** a `scripts/launch` killed half way leaves a
  started box with no job or issue tag, invisible to the table and queue.
  `scripts/recover` lists them: tag each from its screen (`discobox tag`),
  or archive it if it did nothing.
- `scripts/queue list`: act on what's open.

## 7. Say so

One line to the owner: what was down, what you started, what needs them
(their own boxes down, a credential lapsed, a pause still on). Then record
in `scripts/queue` anything started late or still owed.
