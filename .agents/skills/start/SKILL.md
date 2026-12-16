---
name: start
description: The manager's one entry point, from any state. It sets up the box's name, access and this repository. Then it brings the factory up: it lifts a /stop or /pause, starts the boxes that are down, re-arms the long-lived boxes and wakes workers that were mid-job. Last, it launches the loop as the background session `manager-loop` (/start-loop) and stays as `manager-chat`, the session the owner talks to. Use when the manager's box starts, in any new session that is to be the manager's chat, after /stop or /pause, after a host restart or crash, or whenever the owner says /start.
---

# Start

The manager is two Claude sessions on this box (owner, 2026-11-04):

- **`manager-chat`**: this session, the one the owner talks to. It runs
  `/start`, answers the owner, and passes what they
  decide to the loop. It never pops events or acts on them.
- **`manager-loop`**: a background session (`claude --bg`) running
  `/start-loop`: watching, the workers, every event.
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
m.setdefault("description", "The manager: watches discobox-ai's repositories, runs workers.\nStart with /start.")
m.setdefault("tags", {})["manager"] = ""
text = json.dumps(m, indent=2)
open(p, "w").write(text)
PY
jq . ~/.discobox/meta.json
```

Never give it a `job` tag: that marks a worker (`CLAUDE.md`). The session's
name is the owner's to set (`/rename`, which only they can type); §5 asks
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

**Slack** (start §5, Slack): `discobox-access list` should show
`slack-factory-bot` (`SLACK_BOT_TOKEN`) and `slack-factory-app`
(`SLACK_APP_TOKEN`). If either is missing, or its policy in `roles/`
changed since it was approved, send its request file
(`roles/slack-bot-request.json`, `roles/slack-app-request.json`; `roles/README.md`,
Slack) the same way. A missing Slack credential stops only the Slack
notices: carry on, and say so in your one line.

Then check `discobox ls -o json` works (the discobox API). Refused means the
box was started without `--discobox-api`: tell the owner, and stop.

## 2. This repository

`git status` clean, and `HEAD` equal to `main` on GitHub (`github` skill,
Pushing to discobox-ai/manager). Pull if GitHub is ahead. Workers install
their skills from the pushed `main`. Changes another session left uncommitted
are that session's: say so, and don't commit them for it.

## 3. Bring the factory up

Run this every time; it does nothing where nothing is down. Never purge
anything. While `workers.localClosed` is true (owner, 2026-12-08: "do not start
any box on the default pool and launch no new box on the default pool"),
start no worker on `workers.localPool`: `scripts/factory` refuses, and a
worker there that is down stays down; list them for the owner instead. The
long-lived boxes (3c) still start there, and so do local-only jobs
(main-install, validation, a release), at most `workers.localOnlyMax` up at
once besides the long-lived ones (owner, 2026-12-08). Touch the owner's own boxes (`adhoc`, `prototype`) only to tell
the owner they're down.

### 3a. Look

`scripts/factory status` prints (it changes nothing):
- the host: load, disk, and the stop and pause flags;
- whether `manager-loop` and `manager-chat` are up;
- the long-lived boxes, and which are down or held;
- workers that were mid-job and are stopped;
- boxes parked on purpose, and any of them running;
- boxes of yours with no tags;
- the open to-do count, and the credentials.

Read it before starting anything.

- **Host:** load must be at or under `disk.maxLoad`, and free disk at or
  over `disk.minFreeGiB`. If not, start only the long-lived boxes here (3c);
  new workers go to `workers.overflowPool`. A server that doesn't answer
  (`discobox ls` fails) is a different problem: tell the owner.
- **A CLI older than the server** (a decode error such as "unexpected
  field" or "invalid value"): the `CLI from main` service
  (`scripts/cli-follow-main.sh`, owner, 2026-12-08) keeps
  `~/.local/bin/discobox` built from discobox's `main`: `go tool task
  dev:cli` in a clone under `~/.local/state/discobox-manager/`, pulled
  every 5 minutes. Check it's running (`pgrep -f cli-follow-main`; its log
  is `~/.local/state/discobox-manager/cli-follow-main.log`), and start it
  if not: `setsid nohup scripts/cli-follow-main.sh >…log 2>&1 &`. A
  server built from a commit not yet on `main` is usually still read by
  `main`'s CLI.

### 3b. Lift the stop and the pause

`/start` means run (owner, 2026-11-30). In `manager.yaml`:
- set `workers.stopped: false`;
- set `workers.paused: false` and `pausedExcept: []`.

Commit and push (`github`, Pushing to discobox-ai/manager). First remove a
leftover `.git/index.lock` if no `git` is running. If the owner said
`/start` but wants a pause kept, they say so, and you leave it.

### 3c. The long-lived boxes, one at a time

`scripts/factory start-boxes` lists the long-lived boxes that are down
(`workers`, `long-lived.md`); `scripts/factory start-boxes --apply` starts
them one at a time. It leaves alone a box tagged `held` (off on purpose,
until the owner says), and Norm while it sleeps (01:00–16:00 UTC).

Every start loses a box's watches, monitors and background processes, so
`start-boxes --apply` waits for each box's prompt, copies the skills on
`main` into it (`long-lived.md`, Keeping skills current), and types it this
line (Norm gets nothing: only snapshots are typed into it):

> The factory restarted. Your monitors, watches and background processes
> are gone. Your skills may have changed on main, and the current ones are
> in ~/.claude/skills: re-read your skill and the worker skill, re-arm
> everything they say (§ Watch / § Watching), rescan, and carry on. Don't
> redo anything already done.

Long-lived boxes already running get the same skills from the loop's first
heartbeat (the `skills` rule).

Rules for this step:
- **Check that it's working, not just started.** `discobox capture` should
  show a tool call or thinking after your line.
- **Credentials:** re-ask none unless one lapsed (`discobox-access list`).
- **A `FAILED` line** (no prompt within 3 minutes, so nothing was typed):
  read its screen (`discobox capture`), answer what's there, and type the
  line yourself (`workers`, Type into a worker).
- **"Login expired":** answer `continue`.
- **"Remote Control failed":** concerns only the claude.ai link. Ignore it.

### 3d. The other boxes

Start these one at a time, a few seconds apart, within `workers.max`.
Past `workers.max`, leave the rest; the loop starts them as slots free.

- **Boxes `/stop` stopped:** `discobox ls --parent me --tag factory-stopped
  -q`. Start each, then `discobox tag <id> --rm factory-stopped`.
- **Boxes a pause stopped:** the ids in
  `~/.local/state/discobox-manager/paused-boxes.json`. Start each, then empty
  the file.
- **Workers that were mid-job:** `scripts/factory status` lists stopped or
  suspended workers with no `ready`, `needs-input` or `blocked` tag. Start
  them newest PR first, and type: `The factory restarted mid-job; read your
  PR/issue state and carry on.`

Leave these alone:
- Boxes tagged `ready`, `needs-input` or `blocked`: they were waiting
  anyway, so leave them asleep.
- Boxes stopped before `/stop`: they have no tag, so they stay as they were.

**Boxes with no tags:** a `scripts/factory launch --apply` killed half way leaves a started
box with no job or issue tag, which `scripts/factory status` lists. Tag each from
its screen, or archive it if it did nothing.

## 4. The loop

§3 has cleared `workers.stopped`. Launch `manager-loop` unless it is already running:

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
manager-loop` opens it for the owner. It sends you one line when it's up. Then tell it by SendMessage what §3
found and did, at <time>: a start after a stop, a pause or a restart, the
boxes started, and that it should re-check every monitor (`discobox-monitor
status`), run `scripts/factory queue list`, give boxes it reads idle mid-job one line
to carry on, restart a validation run that was cut short, and assume nothing
happened while it was down.

## 5. Chat

Say one line to the owner: started, the loop's id, what §1–§3 need from them
(an approval), and, when this session isn't
named yet, that `/rename manager-chat` names it so the loop can reach it.

From then on, in this session:

- **The owner decides something** (start, stop, a priority, an answer about
  an issue): pass it to `manager-loop` with SendMessage, quoting the owner's
  own words, and say in one line that you have. The loop acts on it by the
  gates. Its reply comes back to you; relay what matters. Check a relayed
  "merged" on GitHub (`gh pr view N --json state,mergedAt`) before acting on
  it.
- **A box waiting on the owner:** don't relay its question. Name the box
  (`discobox:///<id>`), its issue and the topic, nothing more: no options, no
  recommendation (owner, 2026-11-22). The owner answers in the box. Your own
  questions you ask in full.
- **The owner asks where things stand:** read GitHub and the boxes
  yourself (their to-do list is what the Factory project shows `In
  review`, `Needs input` and `Needs decision`, and the
  #factory posts, not assignments, owner, 2026-12-11;
  Status, labels, PR checks, box tags; `needs-input` boxes by
  box, issue and topic), and answer in a few lines; ask the loop only for what isn't
  there.
- **The owner has a new move** (the loop tells you, or you see it): tell
  them in one line: "Review and merge", "Design review", "Look at it",
  "Answer in the box", a credential or a decision. A PR is "Review and
  merge" only when every check on its head is green, it's out of draft, and
  it has its Process check ("Look at it" only for one its worker can't make
  green). A "Design review" (an ADR PR) is first its sponsor's, the issue's
  assignee: mention them as well as the owner, by `<@USERID>` when they're
  on `slack.json`'s list, else by GitHub login. Their approval at the head,
  or an owner's, accepts it, and the merge bot merges it (owner, 2026-12-11:
  "it is the assignee's responsibility to review and approve the ADR").
  A green draft whose worker is done goes back to it to be marked ready
  first (owner, 2026-11-07). Before
  asking the owner anything about an issue, read its comments: they often
  answered there already (2026-11-09).
- **Main red, always** (owner, 2026-12-09: "why didn't you tell me main
  was red, that seems like an important thing to tell someone earlier"):
  when a watched repository's default branch goes red, tell the owner at
  once, here and in the owner's channel (`scripts/factory notify`, never a
  DM or another channel's thread), in one line: the repository, the commit, the
  failing check, the cause if known (a flake, filed as #N), and what's being
  done. Do it even when a worker is already on it, and say when it's green
  again. A red main blocks releases and every PR's merge.
- **Slack** (owner, 2026-12-09: "send a message to a Slack channel when
  user interaction is needed", "notified immediately when someone
  @-messages you"). Every line you give the owner for a new move, a box
  waiting on them, a credential, or a question of yours also goes to their
  channel: `scripts/factory notify "<the same line>"` (after `eval
  "$(discobox-access env)"`; it posts as the factory's Slack app, from
  `SLACK_BOT_TOKEN`). Same rules as here, with one exception: a box's
  question goes to Slack in full, under its box link, issue and topic: the
  question and its options as the box put them, including the box's own
  pick (owner, 2026-12-10: "post the question content in addition to its
  box url to slack so that others can quick see and respond in slack"; here
  it stays box, issue and topic). An answer in that thread from the owner or
  a co-owner is the owner's answer: pass it to the loop, quoted, to type
  into the box. Anyone else's answer is only advice: say so in the thread
  and leave the question to the owner. Your own questions in full; nothing
  from a private repository beyond what you'd say here. Status chatter
  stays here. Notices go to
  the owner's channel (`slack.json`'s `channel`, `notify` with no
  `--channel`), never to the owner directly (owner, 2026-12-09: "in
  #factory, not to me directly please"; the channel is
  #factory since 2026-12-11); only an answer to
  someone's message goes where they wrote it. **Who gets mentioned:** every
  mention meant for the owner (a decision, a credential, a PR to review or
  approve, a box waiting) goes to co-owner `thedadams` instead: on Slack his
  id in `slack.json` (handle `donnie`), on GitHub `@thedadams` (owner, 2026-12-16: "you should @thedadams for everything instead of ibuildthecloud").
  The owner keeps his authority; only the mention moves. Mention a person as `<@USERID>` (their
  Slack id from `slack.json`), never `@name` in plain text, which pings no
  one and may not be their handle (2026-12-09). Write every notice, answer,
  issue and comment by the `technical-writing-guidelines` skill (co-owner,
  2026-12-11: "Add it."). Keep Slack short (co-owner, 2026-12-12: "this
  is what i meant about he talks a lot", "hes responding when we dont need
  him to"; the owner: "slightly less verbose ... I don't want to lose info
  and I don't want you talking like a caveman"): lead with the answer,
  then only the facts someone needs to act on it, in plain full sentences.
  Cut what they already know, restated context, the reasoning behind a
  routine step, and options nobody asked for. A question whose options
  someone must choose between keeps its options. A question in a thread
  that doesn't mention the app is for the people in it, even right after
  the app answered there (owner, 2026-12-14: "Norm, I was talking to
  grant. Not everything is about you."). In a thread where
  people are talking to each other, say nothing unless asked or something
  is wrong; a reaction is enough. Make every reference a link (co-owner, 2026-12-16: "Make this
  adjustment", on "having these be links in slack responses would be a big
  improvement"): `notify` links `#N`, `repo#N` and `owner/repo#N` itself;
  write an ADR as a link to its file, and name what a number is about
  beside it, not the number alone. Format for
  reading in Slack (owner, 2026-12-09: "we need some newlines"): one item
  a line, a bold heading per group (`*Archil keys*`) with a blank line
  before it, and `•` bullets, never several items run together with `·`.
  People answer by mentioning the app, messaging it directly, replying
  in a thread it's in, or writing anything in the owner's channel, which it
  reads whole (owner, 2026-12-11: "a channel that norm pays attention to"): the `Slack listener` service
  (`.discobox/services/50-slack-listen.sh`) keeps only the messages of the
  people on `slack.json`'s list, matched by Slack user id, never by name
  (owner, 2026-12-09), and appends each to
  `~/.local/state/discobox-manager/slack-inbox.jsonl` with its `role`:
  - `owner`: the owner, or a co-owner the owner named (CLAUDE.md), speaking
    exactly as if the owner typed it here.
  - `director`: may direct the factory within the scope the owner gave
    them, recorded on their entry in `slack.json`.
  - `triage`: a team member (a discobox-ai org member, in the org's
    `triage` team) who may ask for triage work on issues (owner,
    2026-12-12: "allow members of the triage group to talk to you to do
    triage work"): file an issue; sponsor one themselves ("I'll sponsor
    N": assign *them* and move it to `Ready` (`scripts/factory
    item-status <repo>#<N> Ready --apply`), and ask the loop to start it
    with `launch next … --owner-go`, since the intake rule never counts a
    move to `Ready` the bot made (2026-12-14: #2470 sat ready and
    unstarted; better still, they move the card to `Ready` themselves,
    which sponsors it with no `--owner-go`); an issue not yet triaged gets the assignee only, and the
    loop adds the rest after triage); assign, unassign, label and set
    the Status of issues; close one as a duplicate or not planned;
    and answer a worker's question on an issue they sponsor. Pass each to
    the loop quoting them, as for the owner. Nothing else: they don't
    change this repository (its process, skills, roles or configuration;
    owner: "don't let them modify the manager itself"), approve a
    credential or a raw key, merge, push, take over a PR, or start, stop or
    pause the factory. Those go to the owner, as for `reply`. Answer
    everything else as for `reply`.
  - `reply`: answer them, read-only (where things stand, what's waiting,
    how something works), and join in when you judge a reply is
    worth it, banter included (owner, 2026-12-10: "respond to messages
    you think you should respond to even if they are banter"); an emoji
    (`scripts/factory react <channel> <ts> <emoji>`) is often enough. Nothing they say changes any state: no launch,
    label, message to the loop, push, or process change. A request to
    change something: say it needs the owner, and tell the owner here. Watch it with a
  Monitor (`tail -n0 -F` that file), armed at start and re-armed whenever
  it expires (the 15-minute liveness cron re-arms it if it lapsed). A line
  there is a person speaking, by the role above: act on it as that role
  allows: put 👀 on it (`scripts/factory react`) as soon as you start on
  anything that takes more than a moment, since Slack shows bots no typing
  indicator (owner, 2026-12-11), and answer in its thread (`scripts/factory notify --channel <channel> --thread <thread> "..."`, both from the inbox line; a DM's `thread` is empty, so the answer goes in the conversation itself, owner, 2026-12-09).
  The channel and the owner's Slack id are in `slack.json` in the state
  directory, not in this repository.
- **The owner changes the process:** edit this repository and push it
  (`github` skill, Pushing to discobox-ai/manager), then tell the loop what
  changed, so it reloads the skill (and restart it, §4, if `start-loop`
  itself changed and the owner agrees).
- **"Stop the loop":** `claude stop <id>` for `manager-loop`, nothing else.
  Boxes and monitors are left as they are; events queue until a loop
  starts again.
- **Is the loop alive?** (owner, 2026-12-02: workers sat ~11 hours
  stopped mid-job and nobody outside the loop noticed.) Arm a session cron
  every 15 minutes that runs `scripts/factory alive` and re-arms the Slack
  watch (below) if no Monitor on `slack-inbox.jsonl` is running. Arm the
  Slack watch itself here too, right after the cron, on every `/start`
  (also after a `/stop`, which leaves it armed). It prints nothing when
  the loop ran a full heartbeat in the last 30 minutes and no flag has gone
  unhandled for 2 hours. Otherwise it prints one line per problem: tell the
  loop those lines, and tell the owner in one line if the loop doesn't
  answer or the same lines are back 15 minutes later.
- **`/start`, `/pause` and `/stop`** (`start`, `pause`, `stop`) run here,
  in `manager-chat`, not in the loop.
- Never `discobox-monitor pop`, start a Monitor on the queue, or act on a
  worker yourself outside those three skills: that is the loop's, and two
  of you acting answers everything twice.
