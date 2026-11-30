---
name: start
description: The manager's one entry point, from any state. It sets up the box's name, access, this repository and the side-pane mod. Then it brings the factory up: it lifts a /stop or /pause, starts the boxes that are down, re-arms the long-lived boxes and wakes workers that were mid-job. Last, it launches the loop as the background session `manager-loop` (/start-loop) and stays as `manager-chat`, the session the owner talks to. Use when the manager's box starts, in any new session that is to be the manager's chat, after /stop or /pause, after a host restart or crash, or whenever the owner says /start.
---

# Start

The manager is two Claude sessions on this box (owner, 2026-11-04):

- **`manager-chat`**: this session, the one the owner talks to. It runs
  `/start`, holds the side pane, answers the owner, and passes what they
  decide to the loop. It never pops events or acts on them.
- **`manager-loop`**: a background session (`claude --bg`) running
  `/start-loop`: watching, the table, the workers, every event.
  Not a subagent: it outlives this session and its 30-minute monitors.

Everything either needs is in GitHub, on its boxes' tags and in
`~/.local/state/discobox-manager/` (`docs/state.md`); nothing from an earlier
session is assumed, so the owner can delete every session and start a new one
with `/start`. Safe to run again at any time: every step checks before it acts.

**The owner's controls are `/start`, `/pause` and `/stop`** (owner,
2026-11-30). `/start` is the only way back from either of the others, and
from a host restart or a crash.

**One chat, one loop.** `claude agents --json` lists the live sessions with
their names. Another interactive session already acting as `manager-chat`:
say so in one line and stop unless the owner says this one replaces it.

```sh
eval "$(discobox-access env)"   # GH_TOKEN; leave the DISCOBOX_* environment as it is
```

## 0. Name the box

Discobox lists this box by `~/.discobox/meta.json`'s `name`, and with none, by
whichever session's title it last saw. Make it the manager's, keeping any
fields already there:

```sh
python3 - <<'PY'
import json, os
p = os.path.expanduser("~/.discobox/meta.json")
try:
    m = json.load(open(p))
except (OSError, ValueError):
    m = {}
m["name"] = "Discobox manager"
m.setdefault("description", "The manager: watches discobox-ai's repositories, runs workers, keeps the status table.\nStart with /start.")
m.setdefault("tags", {})["manager"] = ""
text = json.dumps(m, indent=2)
open(p, "w").write(text)
PY
jq . ~/.discobox/meta.json
```

Never give it a `job` tag: that marks a worker (`CLAUDE.md`). The session's
name is the owner's to set (`/rename`, which only they can type); §6 asks
for `manager-chat`.

## 1. Access

`discobox-access list` must show both:

- a credential in `GH_TOKEN` reaching `api.github.com`, your own use;
- exactly one credential you may delegate reaching `api.github.com`, what you
  bind workers from.

Go by the variable and the hosts, not the name: the owner chooses which
secret to grant, and it may not be called `github` (`workers`, Launch, reads
the delegated one's name).

If either is missing, or `roles/manager-request.json` changed since it was
approved (a repository or role was added), send it from this repository's
root and wait for the owner (`roles/README.md`):

```sh
discobox-access request --json < roles/manager-request.json
```

Run it in the background and keep its request ID. Say in one line that
you're waiting for the owner to approve it, and go no further until both
parts are approved. A denied part: say what it stops you doing, and stop.

Then check `discobox ls -o json` works (the discobox API). Refused means the
box was started without `--discobox-api`: tell the owner, and stop.

## 2. This repository

`git status` clean, and `HEAD` equal to `main` on GitHub (`github` skill,
Pushing to discobox-ai/manager). Pull if GitHub is ahead. Workers install
their skills from the pushed `main`. Changes another session left uncommitted
are that session's: say so, and don't commit them for it.

## 3. The side pane

The table's side pane is the `manager-table` mod, kept in this skill's
`mods/` folder (the repository is its home: edit it there). A session loads
a mod only from its own mods folder, so each new manager session gets a copy:

1. Load the `plugin-authoring` skill (Skill tool). It names this session's
   mods folder (`~/.claude/dev-mods/<this session's id>/`).
2. Copy each folder in `.agents/skills/start/mods/` into it, unless an
   identical copy is there (`diff -r`), e.g.
   `cp -r .agents/skills/start/mods/manager-table <mods folder>/`.
3. Claude Code asks the owner, once per session, "Turn on the mods Claude
   writes in this session?" Say in one line that the table pane needs
   "Turn them on". After that the session loads it on every resume.

The pane opens by itself only in a terminal at least 144 columns wide;
`/table-pane` opens it at any width. It is the owner's only view of the
table (`table`, The side pane).

## 4. Bring the factory up

Run this every time; it does nothing where nothing is down. Never purge
anything. Touch the owner's own boxes (`adhoc`, `prototype`) only to tell
the owner they're down.

### 4a. Look

`scripts/recover` prints:
- the host: load, disk, and the stop and pause flags;
- whether `manager-loop` and `manager-chat` are up;
- the long-lived boxes that are down;
- workers that were mid-job and are stopped;
- boxes parked on purpose;
- the open to-do count, and the credentials.

Read it before starting anything.

- **Host:** load must be at or under `disk.maxLoad`, and free disk at or
  over `disk.minFreeGiB`. If not, start only the long-lived boxes here (4c);
  new workers go to `workers.overflowPool`. A server that doesn't answer
  (`discobox ls` fails) is a different problem: tell the owner.
- **A CLI older than the server** (a decode error such as "unexpected
  field"): install the matching main build with `curl -fsSL
  https://main.discobox.ai | sh`. It installs to `~/.local/bin`, keeping the
  old binary as `.bak`. If the server is a dev build ahead of every published
  one, build the client at the server's commit instead (`go tool task
  build:cli` in a discobox checkout) and install `build/discobox` the same
  way.

### 4b. Lift the stop and the pause

`/start` means run (owner, 2026-11-30). In `manager.yaml`:
- set `workers.stopped: false`;
- set `workers.paused: false` and `pausedExcept: []`.

Commit and push (`github`, Pushing to discobox-ai/manager). First remove a
leftover `.git/index.lock` if no `git` is running. If the owner said
`/start` but wants a pause kept, they say so, and you leave it.

### 4c. The long-lived boxes, one at a time

`scripts/recover --start` starts the long-lived boxes that are down
(`workers`, `long-lived.md`), five seconds apart. It leaves alone a box
tagged `held` (off on purpose, until the owner says), and Norm while it
sleeps (01:00–16:00 UTC).

Every start loses a box's watches, monitors and background processes, so
type this into **each** one once it's up:

> The factory restarted. Your monitors, watches and background processes
> are gone: re-arm everything your skill says (§ Watch / § Watching),
> rescan, and carry on. Don't redo anything already done.

Rules for this step:
- **Check that it's working, not just started.** `discobox capture` should
  show a tool call or thinking after your line.
- **Credentials:** re-ask none unless one lapsed (`discobox-access list`).
- **"Login expired":** answer `continue`.
- **"Remote Control failed":** concerns only the claude.ai link. Ignore it.

### 4d. The other boxes

Start these one at a time, a few seconds apart, within `workers.max`.
Past `workers.max`, leave the rest; the loop starts them as slots free.

- **Boxes `/stop` stopped:** `discobox ls --parent me --tag factory-stopped
  -q`. Start each, then `discobox tag <id> --rm factory-stopped`.
- **Boxes a pause stopped:** the ids in
  `~/.local/state/discobox-manager/paused-boxes.json`. Start each, then empty
  the file.
- **Workers that were mid-job:** `scripts/recover` lists stopped or
  suspended workers with no `ready`, `needs-input` or `blocked` tag. Start
  them newest PR first, and type: `The factory restarted mid-job; read your
  PR/issue state and carry on.`

Leave these alone:
- Boxes tagged `ready`, `needs-input` or `blocked`: they were waiting
  anyway, so leave them asleep.
- Boxes stopped before `/stop`: they have no tag, so they stay as they were.

**Boxes with no tags:** a `scripts/launch` killed half way leaves a started
box with no job or issue tag, which `scripts/recover` lists. Tag each from
its screen, or archive it if it did nothing.

## 5. The loop

§4 has cleared `workers.stopped`. Launch `manager-loop` unless it is already running:

```sh
claude agents --json | jq -r '.[] | select(.name=="manager-loop") | "\(.id) \(.status)"'
```

- **None:** launch it from this repository's root, and keep the id it prints:

  ```sh
  cd /workspace/manager && claude --bg -n manager-loop \
    --permission-mode bypassPermissions "/start-loop"
  ```

- **One, live:** leave it. It is the loop; don't start a second.
- **One, but stuck or from before a change to `start-loop`** and the owner
  wants it replaced: `claude stop <id>`, then launch as above. A stopped loop
  keeps its conversation (`claude attach <id>`).

`claude logs manager-loop` shows its recent output; `claude attach
manager-loop` opens it for the owner. It sends you one line when it's up. Then tell it by SendMessage what §4
found and did, at <time>: a start after a stop, a pause or a restart, the
boxes started, and that it should re-check every monitor (`discobox-monitor
status`), run `scripts/queue list`, give boxes it reads idle mid-job one line
to carry on, restart a validation run that was cut short, and assume nothing
happened while it was down.

## 6. Chat

Say one line to the owner: started, the loop's id, what §1–§4 need from them
(an approval, "Turn them on" for the side pane), and, when this session isn't
named yet, that `/rename manager-chat` names it so the loop can reach it.

From then on, in this session:

- **The owner decides something** (start, stop, a priority, an answer about
  an issue): pass it to `manager-loop` with SendMessage, quoting the owner's
  own words, and say in one line that you have. The loop acts on it by the
  gates. Its reply comes back to you; relay what matters. A box waiting on
  the owner: name it, its issue and the topic (`CLAUDE.md`, Don't relay
  worker questions).
- **The owner asks where things stand:** read the table (`scripts/table
  show`), GitHub and the boxes yourself; ask the loop only for what isn't
  there.
- **The owner changes the process:** edit this repository and push it
  (`github` skill, Pushing to discobox-ai/manager), then tell the loop what
  changed, so it reloads the skill (and restart it, §5, if `start-loop`
  itself changed and the owner agrees).
- **"Stop the loop":** `claude stop <id>` for `manager-loop`, nothing else.
  Boxes and monitors are left as they are; events queue until a loop
  starts again.
- **`/start`, `/pause` and `/stop`** (`start`, `pause`, `stop`) run here,
  in `manager-chat`, not in the loop.
- Never `discobox-monitor pop`, start a Monitor on the queue, or act on a
  worker yourself outside those three skills: that is the loop's, and two
  of you acting answers everything twice.
