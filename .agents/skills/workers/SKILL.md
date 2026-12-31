---
name: workers
description: Start, steer, check and retire worker discoboxes for the manager. Use when launching a worker for an issue, typing into one, reading its screen, answering its mechanical prompts, approving its credential requests, or retiring it.
---

# Workers

The box's own environment already points `discobox` at the right server:
don't set or unset `DISCOBOX_SERVER`, `DISCOBOX_API_URL` or `DISCOBOX_TOKEN`
(owner, 2026-11-04). GitHub comes from:

```sh
eval "$(discobox-access env)"   # GH_TOKEN
```

This skill has three companion files in this folder, read when their topic
comes up:

- [`long-lived.md`](long-lived.md): the boxes that never retire: the merge
  gate (Auto-merge), the merge bot, the pr-check boxes, Norm's hourly
  update, Keeping skills current, and the per-PR `pr-review` boxes that
  replaced merge-score.
- [`releases.md`](releases.md): Cutting a release, Release validation boxes,
  Release docs, and Main builds install.
- [`tracks.md`](tracks.md): Feature tracks (none open today).

A pointer such as "`workers`, Release docs" means the section of that name
in this file or one of those.

## Launch

**Use `scripts/factory launch`** (owner, 2026-11-04). It reads the harness, server,
fork owner and default branch from `manager.yaml`, the role from the worker
skill, and the one delegated GitHub secret. It runs the box, tags it, and
moves a deliver or ADR issue to `In progress` in the Factory project,
with a comment naming the box. Never type `-H <harness>` or the
rest of the command by hand: a hand-typed harness matches `manager.yaml`
only until the owner changes it.

**It is a dry run unless `--apply`**: it prints the pool, harness, role,
the `discobox run` line and what follows, and any refusal. It refuses, each
naming its gates row or `manager.yaml` key:

- `workers.stopped`; `workers.paused`, for an issue outside `pausedExcept`
  (or no issue) unless `--ignore-pause`, which is only for the owner's
  explicit ask;
- this checkout dirty or not at `origin/main`;
- `workers.max` reached (running or starting boxes you created with a
  worker job, ad-hoc and prototype boxes included), `workers.triageMax` for
  a triage box, and a host past its limits for a box that must stay local
  (Load and disk);
- **an issue a live box already holds** (tagged `repo` and `issue`; only the
  two validation boxes of one run share one);
- no single delegated GitHub secret.

**The heartbeat launches ready work itself** (owner, 2026-12-09: "yes
build it, we need to fix this crap"). On `--apply`, its `ready-launch`
rule queues a `factory launch next --repo R --issue N` for each
issue whose Status is `Ready`, and each `New` issue (its
triage), with no live box (five a run), and its `pr-review` rule queues each first review
(a follow-up wakes the PR's own review box). A
background launch runner (`factory launch-runner`, `factory/src/launchqueue.ts`)
works the queue one launch at a time, with every gate `factory launch`
applies, and logs to `~/.local/state/discobox-manager/launch-runner.log`.
A launch that made a box it couldn't tag exits 3 and isn't retried
(`factory status` lists the box untagged). One whose pool never delivered
the box its source (archil's pool agent not ready, 2026-12-09) removes the
box, exits 4, and **holds the queue**: the launch goes back to its head,
nothing runs for 10 minutes (`launch-hold.json`), then the next heartbeat's
runner tries again, so a down pool costs one probe a hold, not a dead box
per queued launch. Leave held launches queued; don't relaunch them by hand.
Launch by hand only what the heartbeat doesn't: an owner's direct request,
a fix-ci or rebase it flags, a long-lived box.

**What starts next: `scripts/factory launch next`.** It ranks every open
issue by `docs/labels.md`, Next up (new issues to triage first, flakes
first; then `Ready` by group, priority, oldest; then the untriaged
backlog), skips any a live box holds or `pausedExcept` leaves out, picks the
skill (`docs/gates.md`, `Ready` and a free slot: `deliver-issue`;
`propose-adr` for an open design question no merged ADR covers, never a
fast track (owner, 2026-12-11); `triage-issue` when untriaged),
prints why, and with `--apply` launches it.

```sh
scripts/factory launch next --apply      # the next issue, its skill, and why
scripts/factory launch deliver-issue --repo discobox-ai/discobox --issue 566 --apply
scripts/factory launch triage-issue  --repo discobox-ai/discobox --issue 561 --apply
scripts/factory launch propose-adr   --repo discobox-ai/discobox --issue 564 --apply
scripts/factory launch deliver-issue --repo discobox-ai/discobox --issue 564 --apply -p 'Deliver #564. Investigate first; ADR only.'
scripts/factory launch validate-release --repo discobox-ai/release-validation --issue 3 --no-source --apply -p '/validate-release fresh v0.18.1'
scripts/factory launch ...               # no --apply: print the plan and refusals, launch nothing
```

- **Keep the prompt short: the task and its scope only.** Put everything the
  worker needs into the issue. The proxy judge clips a prompt at 256 bytes
  and reads the cut as hidden instructions. A prompt that mentions
  credentials, grants or discobox-access is refused as handing out
  privileges.
- **Name the job's limits in the prompt** when they differ from the skill:
  "ADR only: draft it as Proposed, stop when its PR is green".
- **A launch that prints an error can still make a working box** (seen with
  push rejections and decode errors). Before launching again, list the boxes
  you created and look for the new one. Two workers on one issue waste a
  slot and fight over the branch; `scripts/factory launch` refuses an issue
  a live box holds, but only once the box is tagged.

### Harness

Workers run `workers.harness` (owner, 2026-11-04). Bug fixes run
`workers.bugHarness` (owner, 2026-11-10): `deliver-issue` on an issue
labelled `type/bug` or `type/flake`, and `fix-ci`. A repository's own
`harness` in `manager.yaml` (`repos[].harness`) overrides both; none is set
today. `--harness` overrides everything. `scripts/factory launch` picks it (its dry
run prints `(bug fix)`), so label the issue's type before launching. A box
keeps the harness it started with.

The prompts and screen-reading in this skill were written against Claude
Code (its permission prompts, `AskUserQuestion` dialogs): check a new
harness's first boxes before trusting the rest. A box trusts its own folder
at every start (discobox#571): a "Trust this folder?" dialog on a worker is a
harness bug. Don't press Enter on it; tell `manager-chat` the box's ID and
the server version.

### By hand

What the script does, for reading and for the boxes it doesn't launch
(ad-hoc boxes). First make sure this checkout is committed and pushed
(`github` skill, Pushing to discobox-ai/manager): `--skills` installs from
the pushed `main`, not from local files.

**The GitHub secret's name is whatever the owner bound you**, not
necessarily `github`. Read it from your delegations each time: the one
credential you may delegate that reaches `api.github.com`.

```sh
GH_SECRET=$(discobox-access list -json | jq -r '[.credentials[]
  | select(.purpose == "delegate" and (.hosts | index("api.github.com")))
  | .name] | if length == 1 then .[0] else "" end')
```

Empty means none or more than one: launch nothing, and tell the owner which
(`discobox-access list`). Never fall back to `github`.

The harness, by hand: `HARNESS=$(sed -n 's/^  harness: *//p' manager.yaml)`
(or `bugHarness:`), passed as `-H "$HARNESS"` to every `discobox run`.

**Workers push to the bot's forks** (owner, 2026-11-03): the bot can't write
to the product repositories. A role that pushes (`github-deliver`) takes
`forkOwner`, and the box gets a `fork` tag:

```sh
FORK=$(sed -n 's/^  forkOwner: *//p' manager.yaml)   # the bot account, discobox-bot
OLDFORK=$(sed -n '/^  formerBots:/{n;s/^ *- *//p;}' manager.yaml)   # ibuildthecloud-bot, while it lasts
```

**The bot moved** (owner, 2026-12-16) from `ibuildthecloud-bot` to
`discobox-bot`. Until `ibuildthecloud-bot`'s open PRs have merged, it is in
`github.formerBots`: what it wrote still counts as the bot's (`scripts/factory`
reads both), and a pushing role also gets `oldForkOwner=$OLDFORK`, so a
worker on one of those PRs can push to `ibuildthecloud-bot/<repo>`, where
its head is (`worker`, GitHub). New PRs come from `$FORK`. When the last one
has merged, drop `formerBots` from `manager.yaml` and `oldForkOwner` from
`roles/github-deliver.json` and `roles/manager-request.json`, and ask again
(`roles/README.md`).

The role is the one the job's skill names in its frontmatter,
`metadata.discobox.role` (`roles/README.md`). Read it each time; it changes
with the skill:

```sh
sed -n '/^---$/,/^---$/p' worker-skills/<skill>/SKILL.md | sed -n 's/^ *discobox\.role: *//p'
```

An ad-hoc box takes `submit`'s role. A label migration (`migrate-labels`)
is tagged `repo=<owner>/<name> job=labels`, with no `issue`, and its prompt
is `Migrate the labels of <repo>.` A role that isn't in
`roles/manager-request.json`'s delegate part for that repository is refused
at launch: add it there and ask again (`roles/README.md`).

`discobox run` resolves the repository and `--skills` with this box's own
git, which has no GitHub login. Without this helper every launch fails with
`could not read Username for 'https://github.com'`. Run it from this
repository's root:

```sh
H='!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f'
export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0= \
  GIT_CONFIG_KEY_1=credential.helper GIT_CONFIG_VALUE_1="$H"
discobox run -d -H "$HARNESS" --skills "$PWD/worker-skills" \
  --bind "$GH_SECRET:GH_TOKEN,policy=roles/<role>.json,owner=<owner>,repo=<name>${FORK:+,forkOwner=$FORK${OLDFORK:+,oldForkOwner=$OLDFORK}}" \
  https://github.com/<repo>@<defaultBranch> \
  -p 'Deliver issue #<N> in <repo>.'
```

**Tag the box right away**, before anything else (`discobox run` has no
flag for tags):
`discobox tag <id> repo=<owner>/<name> issue=<N> job=<job> fork=$FORK base=<defaultBranch> --description '<repo>#<N>: <title>'`
(`fork` only for a role that pushes: deliver, ADR, fix, rebase, ad-hoc).
The worker reads `repo` and `issue` from its tags, waiting a little for
them, then names itself for the issue (`worker`, Name the box). Then move the
issue to `In progress` (`scripts/factory item-status <repo>#<N> "In progress"
--apply`).

## Ad-hoc boxes

The owner never starts boxes; they ask you ("give me a box on discobox for
X"), and you start one they work in by hand. You can read, type into and
approve only boxes you created, so this is what lets the owner's own work
join the process.

```sh
discobox run -d -H "$HARNESS" --skills "$PWD/worker-skills" \
  --bind "$GH_SECRET:GH_TOKEN,policy=roles/github-deliver.json,owner=<owner>,repo=<name>,forkOwner=$FORK${OLDFORK:+,oldForkOwner=$OLDFORK}" \
  https://github.com/<repo>@<defaultBranch> -p '<the owner's topic, or nothing>'
discobox tag <id> repo=<repo> job=adhoc fork=$FORK base=<defaultBranch>
```

Give the owner the box ID. It counts against `workers.max` like any worker.
Don't type into an ad-hoc box or answer its prompts: the owner is driving
it. The only exception is "submit box X".

### Prototype boxes

When the owner wants to prototype something ("prototype X on discobox"),
start an ad-hoc box with the `prototype` skill: same launch and role,
prompt `/prototype <the idea, in a few words>`, tags `repo=<repo>
job=prototype`. When they want no main source but others to read from, use
`--no-source` with `-i OWNER/REPO` for each (`scripts/factory launch`; public
repositories only). The box gets something working fast, with no tests,
review or ADRs, and keeps a `~/prototype.md` of decisions and shortcuts. In
everything else it is an ad-hoc box: you don't type into it.

It ends one of two ways, and the owner says which. **Submit**: "submit box
X", below; the `submit` skill knows a prototype's code is never the PR as it
stands. **Drop**: the owner says the idea didn't hold (or the box ends on
"nothing to submit"): retire the box, filing nothing.

### Pulling a box in (adoption)

A box the owner started on their own joins by adoption: the `adopt` skill
(`/adopt <id or description>`).

### "Submit box X"

The owner says it to you, or types "submit" in the box themselves. When it's
you:

1. Read the bottom of its live screen. Wait until it is idle at its prompt
   with no dialog open; never type over the owner mid-turn.
2. Type `/submit`, then Enter. The box runs the `submit` skill.
3. It may ask the owner questions on the way, tagging itself `needs-input`:
   `manager-chat` names it to the owner ("Answer in the box"). Don't answer
   them yourself.
4. It ends with a fixed comment on the issue (`submit` §5). Read its
   **Outcome** and act by `docs/gates.md`. The box has set its own
   `issue=<N>` tag; set `job=deliver` for *carry-on*. For *waiting-on-adr*,
   keep the box: when its ADR PR merges, set `job=deliver` and type "ADR PR
   #<P> merged; carry on as deliver-issue for #<N>" into it.

## Taking over a PR (owner, 2026-11-07, 2026-12-09)

The owner asks you to "take over PR N" or "adopt PR N into our process".
Only on their word. One procedure for a teammate's PR and a community PR
(owner, 2026-12-09: "combine these two"); a community-review "Take it over"
recommendation the owner accepts enters it at step 1. Once the worker's PR
is open, it's like any other factory PR: Process check, pr-review to 90,
in review, and the owner merges.

0. **Who wrote it** (`gh api repos/<repo>/pulls/<N> --jq
   .author_association`):
   - `OWNER`, `MEMBER` or `COLLABORATOR`: a teammate's. Go to step 1.
   - Anything else: a community PR. Label it `community` and start a
     `community-review` box for it (`github`, Community PRs) with the
     prompt `/community-review <repo>#<N>` and the line `Take over: the
     owner asked to take this PR over; end with a takeover brief.` Wait for
     its recommendation. **Take it over**, with a safety read of the head
     that says **safe**: go on to step 1, with that head's sha and the
     brief. **Close it**, or a read that says **not safe**: stop, and tell
     the owner in one line ("PR N: not taken over, see its review"); they
     decide.
1. **Back-fill the issue(s).** Use the PR's own issue if it has one.
   Otherwise file it from the PR's body (`github`, Filing): Today / Wanted /
   Done when, the PR's description as the design, and what its author
   tested. One issue per independent change. Give it the milestone the
   owner says, else the release the regression is in (say so), with
   Status `Triaged`: the takeover starts once a person sponsors it (an
   assignee moves it to `Ready`; owner, 2026-12-11), so give the owner
   the issue. Leave the PR's design alone: an ADR in it the owner wrote
   is their decision.
2. **Comment on the old PR**: `Taken over by the manager: tracked as #<issue>;
   a bot PR will supersede this one.` Set its milestone to the issue's. On
   a community PR, @-mention its author and thank them: their work is kept,
   credited as co-author.
3. **Launch a `deliver-issue` worker** for the issue (the usual role and
   tags), with the prompt `/deliver-issue <issue>` and the line
   `Take over PR #<old>: deliver-issue §0b.` For a community PR, add
   `Its safety read called <sha> safe; the takeover brief is <comment URL>.`
   The worker cherry-picks a teammate's commits as they are, and a
   community PR's as one squashed commit (owner, 2026-12-09).
4. **When the worker's PR is open**, close the old PR: comment `Superseded by
   #<new>, which carries these commits through review and verify.`, then
   `gh api -X PATCH repos/<repo>/issues/<old> -f state=closed` (the `pulls`
   endpoint is refused). Don't wait for the merge: closing keywords close
   only issues, and two open PRs for one change split the review. If the
   takeover is abandoned, reopen it the same way (`state=open`).

## Platform workers: macOS and Windows (owner, 2026-11-10, 2026-11-11)

We can't run macOS or Windows boxes. The owner runs one agent on each
platform (`manager.yaml` `platformWorkers`): `macos-worker` on a Mac and
`win-worker` on Windows (its project root is the latest disco-vm `main`).
Each is reachable by SendMessage (`ListAgents` shows `<name> [<ref>]`;
they're on Remote Control, so nothing confirms delivery) and holds the
bot account's credential (`github.forkOwner`). **Each is one agent, so its jobs run one at
a time.**

- **Only `manager-loop` gives them jobs**, one at a time each, and keeps
  their queues: the job running and those waiting, in priority order, in
  `scripts/factory queue` (`start-loop`, The to-do list). `manager-chat` never sends
  them work.
- **What goes to them:** what needs that platform: darwin or windows builds
  and tests, real-guest runs (vz on the Mac, hcs on Windows), and fixes that
  only show there. Linux-doable code is written by box workers as usual;
  when a PR needs platform proof, its worker says so (Evidence: "needs
  macOS/Windows verification") and you queue it.
- **Two kinds of job.** *Verify:* run a PR or branch and report; it may push
  fixes to that PR's branch on the bot fork. *Deliver:* an issue whose work
  can only be done on that platform (the owner assigns it): it branches on
  the bot fork from the default branch, fixes, runs it for real, reviews
  with `discobox-review` to sign-off, and opens one PR that `Closes #N` with
  an Evidence section (host, what ran, review state). Never merges. An
  ADR-sized choice goes on the issue as a question for the owner, with its
  recommendation, not into the code.
- **A job is one self-contained message:** the repository and issue, the PR
  and its head sha (or the branch), what to run or fix, what counts as done,
  and where to report. It reports on the issue or PR as a comment (the
  durable record, which the watch sees) and replies to `manager-loop` with
  one line: done, failed or blocked, and the link. A rebase job also carries
  the comment-before-and-after rule (Rebases): they don't read the `worker`
  skill.
- **Next job** only after the last one's comment is up. No reply and no
  comment within the job's own time estimate: send one status question,
  never a resend of the job.
- **Credentials** beyond the bot's (an Apple Developer ID, signing, a
  provider account) go to the owner.
- **Nothing mounts on win-worker's host** (owner, 2026-11-14: a mount during
  testing once froze the whole machine). Every win-worker job message
  carries this guard: no VHD/VHDX or ISO mounts (`Mount-DiskImage`,
  `Mount-VHD`, `diskpart attach`), no HCS or WSL operation that attaches a
  disk at host level, and no host SMB or virtiofs mounts. If a job truly
  needs one, the worker stops and asks the owner on that machine first,
  naming what it would mount and how it unmounts. It runs only on the
  owner's go-ahead, time-boxed, with the unmount in a `finally`. Prefer unit
  tests, builds and the `windows` CI target's own commands.

## Provider credentials (owner, 2026-11-10)

The owner delegated boxd and archil API keys (`manager.yaml` `providers`).
Bind one at launch only to a box whose job needs that real provider (its
issue says so, or its worker asks), with `scripts/factory launch ... --bind
"<providers.X.bind>"`. Always with the hosts: the boxd delegation came back
as any host, so the bind is what keeps the key on boxd.sh. A running box
that needs one asks with `discobox-access request` for exactly that secret
and those hosts, and you approve it. Anything else (another provider, a
wider host) goes to the owner. Ask the owner to renew the boxd grant before
its `expires` date in `manager.yaml`.

## Repositories with an interactive pre-harness

A repository with `.discobox/scripts/pre-harness` (discobox-ai/tour) runs it
before the harness on every primary terminal start. discobox#876 (closed)
fixed prompted boxes hanging there. If a worker there still sits at the
script's screen after launch, step through it to the harness (tour: Enter,
then `c`), and if the harness says "No conversation found to continue", type
the task in yourself.

## Read a worker's state

- `discobox admin box ls -o json`: the runtime state, and the primary
  terminal's title. Claude Code leads the title with `✳` when idle.
- `discobox admin terminal screen <id> primary`: the live screen. **Judge
  only by the bottom of the live screen** (about 15 lines), never by
  scrollback: an old dialog in scrollback was once reported as a pending
  question long after the worker had answered it.
- A screen still showing `esc to interrupt`, or a running background shell
  or monitor, means the worker is working, whatever the title says.
- **A stopped box's screen is readable too** (owner, 2026-11-09):
  `discobox capture <id>` prints its last screen without starting it, and
  `--scrollback N` the lines above. Read it before deciding a stopped box
  finished, asked something, or died (an API or credit error ends a turn
  without a question). Start a box only to type into it.
- **A new box whose screen call says "retry or attach to start it"** isn't
  broken: its primary terminal is waiting for a first attach (2026-12-11:
  three main-install boxes sat 17 minutes this way, two of them retired as
  dead). Attach once, briefly, with `timeout 20 discobox admin terminal
  attach <id> primary </dev/null`, and the harness starts. Note it on the
  discobox issue that tracks it, so it gets fixed rather than worked around.

## A box that misbehaves: find the cause first (owner, 2026-12-23)

The owner: "I kind of need you to more proactively look these issue. All I
do is spin up claude on my laptop in the discobox source and make sure it
can run discobox CLI and just ask it to debug. It's extremely good at it."
On 2026-12-23 boxes came up signed out seven times; the loop reported the
symptom each time, and the owner's own session found the cause in minutes
(#2885, a boot race).

When a box misbehaves (signed out, a terminal that won't come up, a
provisioning failure, a restart that fails, a stuck agent), debug it before
telling anyone:

1. **Read the box itself:** `discobox admin terminal screen`, `discobox
   admin box get <id> -o json` (its runtime state and error),
   `discobox admin exec <id> -- <command>` to look inside (the agent's logs,
   `/run/discobox/`, the harness's files), and `discobox admin audit` for
   what its egress refused.
2. **Read the code:** this box keeps a clone of discobox's `main` at
   `~/.local/state/discobox-manager/discobox-src` (the CLI's source, `start`
   §3a). Follow the symptom into the sandbox agent, the pool agent or the
   CLI until you can name the cause, a file and a line.
3. **Long or needing a pool of its own:** launch a worker for it instead
   (an `adhoc`-style debug box on the affected pool, with the discobox
   source), and keep the loop free.
4. **Report the cause, not the symptom:** file it in discobox (or vm) with
   the evidence and the code it points at, then tell `manager-chat` and
   `manager-slack` in one line: what broke, why, the issue. Get the real
   fix moving: the issue triaged, a delivery started when it has a sponsor.
5. **Don't restart to make a symptom go away** (owner, 2026-12-23: "We
   don't want to mask issues with dumb workarounds. Don't just whackamole
   restart things!"). A restart or a repair that hides a bug isn't a fix,
   and it destroys the state you'd debug. Restart only once the cause is
   found and filed, when the box's own work needs it, and name the issue
   when you do.

Ask an owner only for what the debugging can't reach: a credential, a host,
a decision.

## What a blocked box waits on (owner, 2026-12-12)

A box tagged `blocked` because of another issue or PR also carries
`blocked-on=<refs>`: `2411` for its own repository, `vm#123` for another,
separated by spaces, the same refs as its blocking comment. The worker sets
it (`worker` skill). When you block a box yourself, set it while the box is
awake: `discobox tag <id> 'blocked-on=2411 vm#123'`. Never use commas:
discobox refuses a tag value with a comma, and a box whose `meta.json` has
one gets every tag change refused (409) until the value is rewritten inside
the box (2026-12-28, disco#29's worker). Never sweep sleeping boxes
to add it, because a tag write starts a sleeping box (until discobox#2422).
The heartbeat's `blocker-done` rule flags a live box whose `blocked-on` refs
have all closed. Read its screen, wake it, and clear the tag
(`discobox tag <id> --rm blocked-on`).

## A question without its tag

**Every wait on the owner puts its issue at `Needs input`, however
it was asked** (owner, 2026-12-12: "why are the labels out of sync?"; six
PRs sat in the dashboard's Open group while their workers waited on the
owner, because those asks came as PR comments or credential requests and
the boxes were tagged `blocked`). When you relay an owner move to
`manager-chat` (a decision, a credential, a waiver, a review the gate can't
do), move the issue to `Needs input`, or `Needs decision` for a
choice between designs (`scripts/factory item-status`), in the same step, with a one-line comment naming
the ask, and tag the box `needs-input`, not `blocked`. The heartbeat's
pr-status rule then mirrors it onto the PR.

**When the answer comes, close the wait in the same step** (co-owner,
2026-12-23: "some issues and PRs stay in the blocked or needs input after
they are unblocked or the input is provided"; #2822 and #2846 stayed put).
However it arrives (on Slack, in the box, as a credential you or a person
granted), do all three together:

1. Post it on the issue, quoted and attributed ("Darren, on Slack: ..."),
   so the record is on GitHub, not only in a box.
2. Clear the box's `needs-input` or `blocked` tag.
3. Move the issue back to `In progress`, or to what it waits on next.

The heartbeat's needs-input rule catches what slips through: an issue at
`Needs input` whose box has no tag and no dialog open goes back to `In
progress` (or `Blocked`, when its box is tagged blocked) on its own.

A worker asks the owner with `AskUserQuestion` and tags itself
`needs-input` first (`worker` skill). When the bottom of a box's live screen
shows a question dialog and the box isn't tagged `needs-input`, tag it
yourself:

```sh
discobox tag <id> needs-input --rm ready --rm blocked
```

and move its issue to `Needs input` (`github` skill), with a one-line
comment naming the topic in a few words, not the question. When the dialog
is gone, drop the tag (`--rm
needs-input`) and move the issue back to `In progress`. An ad-hoc box
with no issue gets the tag only.

## Type into a worker

```sh
discobox send <id> '<text>' && discobox send-key <id> Enter
```

`scripts/factory wake <id> '<text>' --apply` starts a stopped box, waits
for its prompt (judged by the bottom of the live screen) and types the
line. A message with newlines stays one message (it arrives as a paste).
Never type into a worker that has a question dialog open: it would answer
the dialog. `factory wake` refuses one (and an owner's box, and Norm's),
and types nothing if a dialog is on screen once the box is up.

## Mechanical prompts you answer yourself

- **Login expired:** type `continue`, then Enter. It isn't a real expiry.
- **First-run permission dialog** ("Make auto mode your default permission
  mode?"): the owner's answer is "No, keep bypass permissions". Press Down,
  then Enter.
- **Stopped on an API error** (owner, 2026-11-04): the monitor says `stopped
  on an error`, and the screen ends with `API Error: The response stopped
  arriving. The response above may be incomplete.` Type `continue`, then
  Enter (if the prompt already holds `continue`, just Enter). Look again
  after 20 seconds; if the error repeats three times, tell `manager-chat`,
  which tells the owner in one line.
- **Woke on its own timer and sits idle at its prompt** (its harness was
  relaunched and didn't take a turn): type `You woke: read
  ~/.discobox/wake/.done/ and carry on.`, then Enter.
- **Idle with no state tag and nothing on screen** for `workers.pauseAfter`:
  it forgot to sleep. Type `Set your state tag and sleep (worker skill,
  Power).`

## Credential requests

Workers get GitHub from their role at launch and rarely ask. Approve a
request when it is appropriate for the box's job: what you would have bound
at launch, such as an adopted box asking for its job's role (`adopt`).
Anything wider (another repository, merge, labels, a draft token, any other
secret) goes to the owner: tell `manager-chat`, which tells them in one
line what it asked for and why (owner, 2026-11-04).

**Provider keys for discobox and vm workers are approved without the owner**
(owner, 2026-12-09: "can we auto approve archil key requests for workers in
discobox-ai/vm"; widened 2026-12-11: "so daytona, boxd, boat, or archil. all
of those are ok to approve"). `heartbeat --apply` approves each pending
`ARCHIL_API_KEY`, `BOXD_API_KEY`, `DAYTONA_API_KEY` or `BOAT_API_KEY`
request whose box is a worker on discobox-ai/discobox or discobox-ai/vm,
asks only to use it (no delegate part), and names only that provider's own
hosts. It answers with the manager's own delegable secret for the provider
(`discobox-access list`, a test account, never a live pool's;
`factory/src/archil-keys.ts`). A provider the manager holds no delegable
secret for prints a `check` line and waits for the owner, and so does any
other request: another repository, a delegate part, a raw key (but see
below), another host. To approve by hand:

```sh
discobox secret request ls -o json            # .secretRequests[] with status pending
discobox secret request approve <id>
```

- **`--secret`:** approve without it first: with it, the CLI first reads the
  box's bindings (GET `/secret-bindings`), which the sandbox role refuses
  (`403 ... not in the sandbox role`), and never sends the approval
  (discobox#616). While more than one secret is delegated (github-bot,
  archil, boxd), the server answers `400 ... name which with --secret` and
  lists their ids: then pass `--secret <sec_ id of github-bot>` (worked
  2026-11-14).
- **One path per route.** The server approves only a request whose every
  route is within one delegated route. A route listing two paths (`GET
  /repos/a/**,/repos/b/**`) or mixing a fork's push with upstream reads is
  refused with `403 no live delegation covers this whole grant`. Deny it and
  send the worker the exact list, one method and path per route: the fork's
  `.git/**`, GET each `/repos/<owner>/<repo>/**`, POST `issues/*/comments`,
  POST `pulls`, PATCH `pulls/*` (#1096).
- A worker asking for the `github` or `github-bot-merge` secret (not `github-bot`; `github-bot-merge` is the merge boxes' alone, and only a person approves it), or for push to
  an upstream `.git`, is asking wider than its role: deny it and say which
  to ask for.
- A worker asking for a credential to change a PR's draft state needs none:
  deny it (`discobox secret request deny ID`) and tell it so.
- `secret request get` and `ls` can't decode an approved request
  (`unexpected field "approvedAs"`): read a pending request before
  approving. Afterwards, the box's own `discobox-access list` or the
  workers monitor tells you it landed.
- A role that keeps turning out too narrow is a change to its file in
  `roles/`, committed and pushed, not a habit of approving.
- **Check the result before you log it.** Run `approve` on its own and read
  its output ("Within:" / "Expires:" means granted; "Request failed" means
  not), then log or announce it. A combined `approve ... && queue add` has
  logged grants the server refused (2026-11-21).
- **Read a request's id before you quote it.** Look it up (`secret request
  ls`), read the answer, then send it to `manager-chat`. Never batch the
  lookup with the message: twice that relayed an invented id (2026-11-28).
- **CLI older than the server** (a decode error such as `unexpected field`):
  upgrade it (`curl -fsSL https://main.discobox.ai | sh`, after checking
  `discobox version` shows the client behind). Until then the API answers
  from inside the box with no token:
  `curl -s https://api.discobox.internal/projects/default/secret-requests`,
  and `POST .../secret-requests/<id>/approve` with the body
  `ApproveSecretRequestBody` in discobox's `api/openapi/server.yaml`.

**A raw Archil key for a live Archil run is the manager's to approve**
(owner, 2026-12-19: "okay, you have raw key delegate for archil and you can
approve"; he gave the manager's `archil-2` binding `--delegate-raw`, and was
told the rule covers this case only, to say if he wants it wider). The
heartbeat never approves one: the loop does, by hand, only when all of these
hold:

- the box is a `deliver` worker on discobox-ai/discobox or discobox-ai/vm
  **clearly working on an Archil validation task** (owner, 2026-12-19: "only
  approve it if the box is clearly working on an archil validation task"):
  its issue or PR is about the Archil driver or provider, and the request is
  for its live run on an isolated Archil test server (the verify-recipes "On
  Archil" step; #2283 and #2518 were the first). Read the issue, the PR and
  the request first; if that isn't clear from them, it goes to the owner;
- the request asks only to use `ARCHIL_API_KEY`, with no delegate part, and
  names only Archil's hosts (`*.archil.com`);
- it lasts at most 8 hours.

```sh
discobox secret request approve <id> --secret sec_v9x0ypjvv2743nv6 --raw file --for 8h   # archil-2
```

A box holding the raw value can send it anywhere, so read the request and
the box's job before approving. Every other raw request (another job,
repository or provider, a delegate part, longer than 8 hours) goes to the
owner, as before.

## Power

Workers sleep whenever they wait and power off when they're done (`worker`
skill, Power). You do the parts they can't:

- **A box that won't stay up** (starting → running → stopped, a wake never
  lands): look for "sandbox's guest init is unavailable" in the start error.
  `discobox admin box repair <id>` rebuilds it in place, keeping its
  workspace, and starts it (2026-12-09). `scripts/factory` starts do this
  themselves. Retire and relaunch only if a repair doesn't hold.

- **Wake a worker whose CI finished.** On a `pr.checks` completion for a
  draft PR of ours whose box isn't running, start the box and type the
  CI-done nudge: "Manager here: every check on PR <P> has finished. Finish
  your skill: evidence in the PR body, mark it ready, tag ready." Don't wait
  for the worker's own `--wake-in` (a server restart once lost it: four
  green drafts sat 90 minutes, 2026-11-15). The heartbeat's `stuck-drafts`
  rule (`scripts/factory heartbeat --apply`) sweeps for the same (`watch`),
  and its `ci-failed` and `conflict` rules wake a sleeping worker for a
  red head or a conflict.
- **Wake a sleeping worker when its work needs it**: a review or comment on
  its PR, a failing check on its head, Evidence missing (`github`, The
  process comment), a rebase it's due (Rebases). **Never for a merge or
  close**: retire it as it sleeps. `discobox start <id>`, wait until its
  terminal is idle at the prompt (`admin terminal screen`), then type one
  line saying why, e.g. `PR #452 has a new review; carry on (deliver-issue
  §6).`
- **Pause a box waiting on the owner.** A box tagged `needs-input` or
  `blocked` whose primary terminal has been idle for `workers.pauseAfter`
  (the `workers` monitor reports busy/idle): `discobox stop <id>`. A
  question dialog keeps the agent from sleeping itself. Note when it went
  idle; while any such box is pending, keep the waiting `pop` no longer than
  the time left (`watch`). It stays `needs-input`: the owner opening it
  starts it again. **Never an owner's box** (`job=prototype` or `adhoc`): it
  waits on them by design (owner, 2026-11-08).
- **A box you stopped that starts again is the owner** (owner, 2026-11-04):
  they opened it to work in it. Leave it running; stop it only once its
  screen has been still for `workers.pauseAfter` after their last input.
- **Capacity counts running workers:** power state `running` or `starting`
  only. Suspended, stopped and archived boxes never count against
  `workers.max` (owner, 2026-11-05). Ad-hoc and prototype boxes count like
  any worker. Count fresh from `discobox ls` before deciding, never from a
  remembered number: `scripts/factory launch` does, refusing past
  `workers.max` and `workers.triageMax` with the numbers (its filter: boxes
  you created, job `deliver`, `triage`, `adr`, `fix-ci`, `rebase`,
  `prototype`, `community` or `adhoc`).

  Waking a worker for its own PR comes before starting new work: at
  `workers.max`, it takes the next free slot ahead of any launch.

`discobox tag` starts a stopped box to write the tag, so a box you tag while
it sleeps is awake afterwards: stop it again if it has nothing to do.

## Security findings (owner, 2026-12-12)

"security is very important we must do the most secure thing": a PR whose
review keeps finding security problems keeps going until none are left.
Don't offer the owner "merge now and file the rest as follow-ups" for a
security finding, and don't stop waking its worker after some number of
rounds. Report progress when it's useful, not as a merge-or-continue choice.

## Who approves (owner, 2026-12-30)

A repository with an `approver` in `manager.yaml` (disco's is its main
developer) sends its unsponsored work to that person, not the owner (owner:
"why me? ... [they are] the main dev for disco repo"). When an issue or PR
there has no sponsor and needs an approval, a design review or a decision,
assign the approver to the issue. That makes them its sponsor, so their
approval counts for the merge bot like any assignee's. Then ask them for it.
A repository with no `approver` sends these to the owner, as before. The
owner and co-owners can still approve or decide anything.

## Security mirrors (owner, 2026-12-29)

discobox-security, disco-security and vm-security are private mirrors
(`mirrorOf` in `manager.yaml`). Their issues and PRs go through the usual
triage, sponsorship, review and process check, with these differences:

- **Every box on a mirror also loads `worker-skills/security`.** Launch ends
  its prompt with `Load the security skill too.` and binds it the mirror
  credential, `github-security`, never the ordinary one.
- **Every mirror issue needs a sponsor**, including test-only and flake work
  (`launch` and `ready-launch` enforce it).
- **An ADR on a mirror is approved, not merged.** When the sponsor approves
  the ADR PR at its head, close it unmerged and launch the issue's delivery
  as for a merged ADR.
- **A mirror PR is never merged**, and it's left out of the merge gate's
  and merge queue's lists. When it is ready (green, reviewed at 90 or
  above, Process check passed), its sponsor approves it at its head. Then:
  1. Before approval, show the sponsor where the fix goes and whether that
     place is public: an internal issue's fix becomes a public upstream PR,
     visible before CI finishes, so timing is the sponsor's call with an
     owner.
  2. After approval, run `scripts/factory mirror-sync --apply --force-due`,
     close the mirror PR unmerged (keep its branch), retire the issue's
     delivery box (it still holds the issue, and launch allows one worker
     per issue), and launch `scripts/factory launch --skill transfer-fix
     --repo <mirror> --issue N --apply`. The issue stays open: the `finished` rule must not close it.
     `transfer-fix` closes it once the upstream merge is confirmed, or an
     owner does after an advisory.
- **An upstream PR from `transfer-fix`** needs the usual approval on the
  upstream before the merge bot merges it. Ask the sponsor to approve it
  there, pointing at the approved mirror PR. The merge bot doesn't trust its
  `Approved-in:` line yet, because nothing it can read verifies the mirror
  approval.
- **An advisory issue never produces a public PR.** Its `transfer-fix`
  hands the patch to an owner in the advisory's private fork. Tell
  `manager-slack` to name an owner in `#factory` with the advisory link,
  where the patch is, and the review evidence. The owner merges, publishes
  and closes it.
- **A new workflow on a mirror.** The sync pushes with its own credential,
  `github-mirror-sync`, the only one with Workflows write, so an upstream
  workflow change reaches the mirror (owner, 2026-12-30). A new workflow
  file arrives enabled, and `mirror-sync` reports it once. Ask an owner,
  through `manager-slack`, to disable it unless it is the mirror's CI:
  ```
  gh api -X PUT repos/discobox-ai/<mirror>/actions/workflows/<file>/disable
  ```
- Keep every vulnerability detail out of public issues, PR text, commit
  messages and Slack beyond `#factory`.

## Rebases

A PR that conflicts with its base is rebased only when it's ready to merge.
Rebasing every conflicting PR after each merge is a rebase storm: each
rebase reruns CI, and the next merge makes most of them conflict again.

- **Ready to merge** is every PR of yours that has been green and out of
  draft, in rank order (`docs/labels.md`, Next up). A box
  stopped on a question still has its PR in this set (PR 1102 sat
  conflicting while its box waited on the owner; owner, 2026-11-14).
- **Keep every one of them rebased** (owner, 2026-11-05: the owner merges
  in any order). The signals: a `pr.conflict` event, the merge bot's
  `needs-rebase` label, a merge-gate "needs a rebase" refusal, and, after
  every merge to a watched repository's base, a recheck of each ready PR's
  `mergeable_state` there (give GitHub a minute: `unknown` means not yet).
- **Ask the PR's own box first** (owner, 2026-12-11: "ask the box that
  created the PR if it exists ... as opposed to spinning up a new box just
  for rebase"; this replaces 2026-12-05's fresh worker). The heartbeat's
  `conflict` rule wakes the box that made the PR with `PR #<P> conflicts
  with <base>; rebase it`, at once, even with every slot full. A box parked
  on a question is left until the owner answers: its dialog holds the input
  (2026-12-11). Only a PR
  with no live box of its own (retired, archived, or down on the closed
  Default pool) gets a new `rebase-pr` worker: `scripts/factory launch
  rebase-pr --repo <repo> --issue <N> -p 'Rebase PR #<P> in <repo> onto
  <base>.'`. Say nothing about the PR's draft state: "keep it a draft" once
  made two workers ask for a credential to turn a ready PR back into a draft
  (2026-11-04). The approval survives a rebase with the same patch.
- **Not** a `Paused` PR, and **not** a PR that isn't green yet: its
  worker rebases as part of its own work.
- **One rebase per PR per base.** Don't ask again while it's rebasing or its
  CI is running, or for a base it's already rebased onto.
- **An ADR PR isn't rebased until the owner approves it** (owner,
  2026-11-20). Every ADR merge conflicts the others on `docs/adr/README.md`'s
  index rows. A green ADR PR is `In review` even with a conflict
  (the heartbeat's `pr-in-review` rule does it), and its `pr.conflict` wakes
  nothing (the `conflict` rule skips it until the owner approves).
  Once the owner approves it on GitHub (their latest review is APPROVED), or
  says to merge it, rebase it then, so the merge bot can merge it. If a
  conflict touches more than the index rows, tell `manager-chat` in one
  line.
- A worker whose box is gone gets a new `rebase-pr` worker, under the same
  rules.
- Every worker comments on the PR before it starts a rebase and again when
  it has pushed (`worker` skill, Rebasing a PR; owner, 2026-11-15), so the
  owner seeing a conflict knows it's handled.

## Retire

**A box kept as evidence is protected, never retired** (2026-12-31: an
evidence box for discobox#2885 was archived by mistake while its other
issue closed, and was purged 15 minutes later). The moment a box is to be
kept, for an investigation, a bug report or an owner who asked, run
`discobox protect <id>` and say so on the issue it's evidence for. While a
box is protected, `discobox rm` and purges refuse it, whoever asks, and only
a person can clear it with `discobox unprotect`. So a retire that reaches it
fails instead of deleting it. A list kept only in a session is no
protection. When the evidence is no longer needed, ask the owner to
unprotect it.

**A triage box is the exception:** it stays, asleep, until its issue
closes, so the owner can go back and talk to it (owner, 2026-12-21). Never
retire one while its issue is open; the `finished` rule retires it when the
issue closes. Wake it only when someone asks to talk to it.

When a worker's PR merges or closes, or its job needs nothing more, retire
it **in the same turn as the `pr.merged` or `pr.closed` event**, whoever
merged it (the owner, the merge gate, the merge bot, a track), without
waking it:

1. Close its issue if the PR didn't (`github`, Closing).
2. **Archive the box:** `discobox rm <id>` (owner, 2026-11-03). No tag
   first: writing a tag starts a sleeping box. Archiving keeps its workspace
   for the retention period (`discobox admin box unarchive <id>` brings it
   back); then it's purged. A 404 means it's already gone.

The heartbeat's `finished` rule (`scripts/factory heartbeat --apply`)
sweeps any you missed, and closes an issue whose PR merged without closing
it (`watch`). It goes by the box's `pr` tag, so when a worker moves on to a
second PR for the same issue, retag it at once (`discobox tag <id>
pr=<new>`): a stale tag once archived a worker mid-rebase (2026-11-18). The
rule doesn't retire a box whose issue is still open with another PR of ours
on it, or after a `Part of` PR: it lists it for you instead.

- **`/tmp` isn't durable:** a stop clears it. Copy files into a box under
  `/workspace/` (`mkdir -p` first; `discobox cp` won't create the
  directory). Before stopping or retiring a box that was working, check its
  `/tmp`; for a box idle for days, skip it.
- **`exec` and `tag` start a stopped box**, and it stays up. Retire stopped
  boxes one at a time (check, then `rm` at once), never exec a batch first,
  and never during a launch burst: ten at once took the host to load 760
  (2026-11-23).
- **Validation boxes wait for the gate.** Archive a validation box only after
  the merge gate's verdict on its run PR: the gate's secret scan can refuse
  a capture, and only that box knows its captures (2026-11-17).
- **Removing a tag:** `discobox tag <id> --rm KEY`. `KEY-` adds a stray tag
  named `KEY-`. Read the tag list the command prints; `discobox ls` can lag.
 Don't archive a box the owner is working in (its screen shows
their session, or they opened it): leave it and say so.

## Load and disk: where a box goes (owner, 2026-11-20, 2026-11-23)

`scripts/factory launch` puts a box on the local default pool while the host has
room: `/proc/loadavg`'s 1-minute figure at or below `disk.maxLoad` and free
disk on `/` at or above `disk.minFreeGiB`. Past either, it launches on
an overflow pool, says why in its plan line, and tags the box with it
(`pool=archil`, `pool=boxd`). With no overflow pool set it refuses.
`workers.max` counts boxes on every pool.

**Overflow is spread evenly** (owner, 2026-12-10: "add boxd into the
rotation ... evenly create the same number across boxd and archil"):
`workers.overflowPools` lists them, and a new box goes to the one with the
fewest live boxes of ours. A pool that just failed to deliver a box its
source is held for 10 minutes (`launch-hold.json`, per pool) and skipped;
the launch runner sends the launch to another pool, and waits only when
every pool is held. `--owner-local` puts one job the owner allowed on the
closed local pool.

**This host's load and disk gate only boxes that go to this host** (owner,
2026-12-01: "the load is only to gate boxes going to local, not to gate the
entire loop"). They never slow or stop launches on the overflow pool, nor
anything else the loop does.

- **Only worker jobs overflow** (owner, 2026-11-23): deliver-issue,
  triage-issue, propose-adr, fix-ci, rebase-pr and prototype. Long-lived
  boxes (`long-lived.md`), validation and release boxes, a live run (an
  issue whose Done when says **live**), and anything launched with `--local`
  stay on this host, and a busy host refuses them.
- **Validation and measurement run on local hardware only** (owner,
  2026-12-01, discobox#1887: "we should update the manager to only run
  validation tests on local hardware"). `validate-release` and
  `validate-main-install` never overflow (`scripts/factory launch` keeps
  every skill outside its overflow list here). A worker job whose work is a
  validation or measurement run (a timing or startup measurement, a
  release-validation follow-up, an end-to-end check its issue asks for on
  real hardware) launches with `--local` too, as #1887's did: archil can't
  start containers and its timings aren't this host's. Hold those, tell
  `manager-chat` once ("load <n>, launches held"), and start them as soon as
  the host recovers.
- **At most `workers.localMax` worker boxes run on this host** (owner,
  2026-11-23). `scripts/factory launch` counts them and overflows past it. With
  `workers.overflowFirst: true`, every new worker box goes to the overflow
  pool from the start; boxes already here stay. **A busy host never holds
  a worker launch** (owner, 2026-12-01: "aren't we supposed to overflow to
  archil WTH"): keep running `scripts/factory launch next --apply` on every
  free `workers.max` slot whatever this host's load or disk; it picks the
  pool. Only the local-only boxes above wait for the host.
- **Over load or `localMax`:** stop the newest-started local workers that
  aren't mid-push (stop, never archive) and tag each `held`. Start them
  again oldest first, one at a time, when fewer than `localMax` run here and
  load is under `disk.maxLoad`, removing `held` as you start each.
  The heartbeat doesn't report a `held` box as asleep. Long-lived
  boxes are never stopped for load.
- **Space local launches out** (`workers.localGapSeconds`): a box adds its
  load a minute or two after it starts, so check the load again before the
  next local one. `scripts/factory launch` enforces it and sends a worker
  job inside the gap to the overflow pool; overflow launches need no gap.
- `--pool POOL` picks a pool outright. `--ignore-load` keeps a box here
  whatever the load (a box the owner asked for here by name, or
  validate-main-install, which must test this host).
- Running work carries on. If the load stays far above `disk.maxLoad` for an
  hour, tell the owner and suggest stopping idle boxes.
- A worker on archil that can't build or test in its box's size: note it on
  its issue, and relaunch it locally when the host has room.

### An archil box that fails to launch (owner, 2026-11-24)

"If a archil box fails to launch, leave it be, create a new one for the
task, that way we can diagnose the issues later." For a box on the archil
pool that ends in `error` before its job starts (a failed machine start, a
data-disk mount, a provision that never finished):

- **Leave it alone.** Don't repair, restart, retire or archive it, and don't
  exec into it.
- Retag it so it no longer stands for the job: `discobox tag <id>
  failed-launch=<repo>#<N> --rm job --rm issue`, which keeps it out of
  the heartbeat's `finished` and `stale-in-progress` rules. A box the
  server won't retag (409) stays as it is. Note the box and its error in one line on the issue,
  and add `failed-launch <id> <error's first line>` to `scripts/factory queue` for
  the owner to diagnose. The owner decides when they're removed.
- **Launch a new box for the job straight away**, to archil again. If that
  fails too, launch the third with `--local`, and leave both failed boxes.
- **Launch on archil one at a time** (2026-11-24: six launched together all
  failed with `502 … pool-agent … meta … context deadline exceeded`). Wait
  for each box to come up or fail before the next.

## Reconcile (owner, 2026-11-23)

The heartbeat's `stale-in-progress` rule reads every watched repository's
open issues (GraphQL) and `discobox ls`, and lists what doesn't line up as
`check` lines. It runs on every heartbeat (`watch`); run `scripts/factory
heartbeat --only stale-in-progress` whenever the owner asks where work
stands. It acts on none of them; act on each, within `workers.max` and
`workers.triageMax`:

| Line | Means | Do |
|---|---|---|
| `in progress with … no box` | `In progress`, no live box | relaunch its job, or move it back to `Ready` and say why on the issue |
| `asleep mid-job` | a worker box stopped or suspended mid-job: no open PR, not tagged `ready`, `blocked` or `needs-input` | start it and wake it on where it was |
| `ready, no box` | `Ready`, a sponsor (`docs/labels.md`, Sponsors), no live box | `scripts/factory launch next --apply` starts the next one (tracking issues with owner steps aren't box jobs: leave them). An unsponsored ready issue isn't listed: it waits for a person |
| `unanswered` | the newest comment on an open issue isn't the bot's: the owner or a reporter said something and nothing answered (owner, 2026-11-25) | read it and act: apply an owner's decision (its Status or labels, a worker started or told); a reporter's reply re-triages it or goes to its box. Then comment, so the issue shows it was seen |
| `untriaged, no box` | `New` (no Status), no live box | `scripts/factory launch next --apply` (it triages new issues first) |

A box whose issue closed is the `finished` rule's: it retires it.

## Disk

**Trim caches first: they are usually the biggest use of disk** (owner,
2026-11-03). `~/.cache` is a partition shared by the boxes on this host, and
the Go build cache there grows without bound (it once held 147 GiB; a
one-day trim freed 100 GiB in seconds). When disk nears `disk.minFreeGiB`,
before anything else:

```sh
du -sh ~/.cache/* | sort -h | tail                 # find the big ones
find ~/.cache/go-build -type f -atime +1 -delete   # Go: entries unused for a day
```

If that frees little (a busy day rewrites the cache fast), trim harder:
`find ~/.cache/go-build -type f -amin +360 -delete` (unused for 6 hours).
Under 15G free, clearing it all (`go clean -cache`) is fine (owner,
2026-11-19); tell `manager-chat`. Never purge boxes or stop running ones to
free disk without the owner.
A build that needs a removed entry rebuilds it, slower but correct. Prefer a
time-bounded trim to wiping it, ideally while no worker is mid-build. Other
caches there (`golangci-lint`, `gopls`, `pnpm`) trim the same way.

Then, if still short: a worker's own Docker build cache isn't shared and can
grow tens of GiB. Have idle workers run `docker builder prune -a -f`, never
`docker image prune -a`, stop any dev image watcher, and keep to one Docker
build at a time.
