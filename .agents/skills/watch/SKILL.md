---
name: watch
description: How the manager watches GitHub and its workers and gets woken — discobox-monitor instances and one waiting pop. Use at the start of every session, and when an event arrives or watching seems to have stopped.
---

# Watch

The manager is woken by **events**, never by polling in its own turns.
Watching is the loop's alone: `start-loop`, in `manager-loop`, enables the
monitors and runs the one Monitor stream. `manager-chat` never pops the
queue.

## Monitors

Enable these once per box (instances survive restarts; `discobox-monitor
status` lists them). Two `github-repo` instances per repository in
`manager.yaml`, because `head` and `branch` narrow everything an instance
sees: with them set it reports only matching PRs and that branch's runs,
not issues or anyone else's PRs.

```sh
eval "$(discobox-access env)"   # github-repo reads GitHub with GH_TOKEN
for r in discobox vm manager review; do
  # Every issue and PR: new issues to triage, PRs without an issue, comments, merges.
  discobox-monitor enable github-repo --name gh-$r      -o repo=discobox-ai/$r -o watch=issues,prs -o interval=1m
  # Workers' PRs (from the bot's forks, so by author, not branch) with their
  # checks and conflicts, and the default branch's CI.
  discobox-monitor enable github-repo --name gh-$r-work -o repo=discobox-ai/$r -o author=discobox-bot -o branch=main -o interval=2m
  # The former bot's PRs, while they last (below).
  discobox-monitor enable github-repo --name gh-$r-work-old -o repo=discobox-ai/$r -o author=ibuildthecloud-bot -o interval=2m
done
```

**The bot's logins** (owner, 2026-12-16): the bot account is `manager.yaml`
`github.forkOwner` (`discobox-bot`), and `github.formerBots`
(`ibuildthecloud-bot`) still has open PRs. An instance takes one `author`,
so each repository has a `-work` pair, one per login, until `formerBots` is
emptied; then disable the `-work-old` instances. The `-old` one needs no
`branch`: the `-work` one already reports the default branch's CI.

**Intervals** (2026-11-18: the bot's 5000 REST calls an hour, shared by
every box, ran out twice with every instance at 1 minute): discobox and vm
at 1m (`-work` 2m); site and release-validation 5m; every other repository
10m, both instances. Set them with `enable --update`. Never have a second
box (a long-lived box, a prototype) watch what these already watch at a
short interval. When the bot runs out again, measure before guessing:
`x-ratelimit-used` from a cheap GET every 5 minutes.

The dashboard (`dashboard/README.md`) uses the same token and no monitor
instances. Its watching costs little: two conditional probes per repository
a minute, free while nothing changed (a 304), then GraphQL. What it spends
from the REST allowance is its collects: about ten calls per PR that
changed, plus the files when the head moved. Below 500 calls left, its
probes stop until the reset, so watching starts no collects then; a page
the owner opens still collects that one PR.

```sh
# Workers: state, primary terminal busy/idle, secret requests.
discobox-monitor enable discobox-box --name workers -o created-by=me
# Disk.
discobox-monitor enable command --name disk -o cmd='df -BG --output=avail / | tail -1' -o every=5m
```

A `pr-labels` command monitor (named for the labels it once kept) also
keeps PRs' `In review` Status every 5 minutes between heartbeats:

```sh
discobox-monitor enable command --name pr-labels --update \
  -o cmd='cd /workspace/manager && scripts/factory heartbeat --apply --only pr-in-review,owner-answer,liveness,ci-approval' -o every=5m
```

A `heartbeat` command monitor runs the full heartbeat every 15 minutes,
outside the loop, so a busy or stuck loop can't skip it (owner,
2026-12-03: heartbeats slipped to 45 minutes while the loop was busy, and
a cron job fires only when the loop is idle). Its output arrives as
events: act on its `check` lines (The heartbeat, 4), and on a `FAILED` or
`refused` line.

```sh
discobox-monitor enable command --name heartbeat --update \
  -o cmd='cd /workspace/manager && timeout 840 scripts/factory heartbeat --apply' -o every=15m
```

A `project-done` command monitor runs `project-sync` every 30 minutes. That
is what sets a closed or merged item to Done in the Factory project
(`docs/labels.md`): the heartbeat's `project-sync` rule walks only open
items, and GitHub closing an issue through a PR's closing keyword moves
nothing in the project (2026-12-30: 231 closed items were still showing
In review, In progress or New). It prints a line per item it moves. Those
are routine, so act only on a `FAILED` line.

```sh
discobox-monitor enable command --name project-done --update \
  -o cmd='cd /workspace/manager && timeout 600 scripts/factory project-sync --apply' -o every=30m
```

A `security` command monitor runs three commands every 5 minutes, once
`manager.yaml` has a mirror (owner, 2026-12-29, the security plan;
`roles/README.md`, Security mirrors). All three print nothing when all is
well.

- `mirror-events` prints a `mirror-event:` line for each mirror issue or PR
  that changed. The mirrors have no `gh-<repo>` monitors: those read with
  the ordinary credential, which can't reach them. Handle each line as you
  would a github-repo event for that item: read the item, and act by the
  gates.
- `advisories` files a mirror issue for each new security advisory.
- `mirror-sync` keeps each mirror's `main` equal to its upstream's when due
  (00, 06, 12 and 18 UTC, catching up after downtime).

Every `advisories:` or `mirror-sync:` line goes to `manager-slack` for an
owner: a new mirror issue filed from an advisory, a mirror that is ahead or
diverged, private reporting switched off, or a failed read. Never fix a
mirror by force-pushing it.

```sh
discobox-monitor enable command --name security --update \
  -o cmd='cd /workspace/manager && scripts/factory mirror-events; scripts/factory advisories --apply; scripts/factory mirror-sync --apply' -o every=5m
```

A worker's PR shows up in both `gh-<repo>` and `gh-<repo>-work`; act on an
event once (same `url` and `kind`). Add or drop a pair when `manager.yaml`'s
repositories change. `discobox-monitor test <monitor> -o … --since 12h`
replays a past window without enabling anything, to check an option.

## The stream

Stream the queue with **one** Monitor tool (owner, 2026-11-03), not a
background `pop --wait`: each event arrives as it lands.

```
Monitor(
  command: "eval \"$(discobox-access env)\"; discobox-monitor pop --follow",
  description: "discobox monitor events (manager: GitHub, workers, disk)",
  timeout_ms: 1800000,
)
```

- Handle each event by `docs/gates.md` as it arrives. `discobox-monitor read
  ID` gives its body.
- A `pr.comment` or `issue.comment` from a worker whose title or body starts
  `**Issue to file**` is a worker handing you an issue: file it (`github`,
  Filing and editing issues).
- A comment on an issue whose Status is `Waiting external`: run
  `scripts/factory heartbeat --apply --only waiting-external` then, not at
  the heartbeat, and re-triage the issue or wake its box.
- A comment by the owner on an issue whose Status is `Needs decision` or
  `Needs input`, in any words, is their answer (`docs/labels.md`,
  The owner answers by commenting): read it and act on it now. The heartbeat's `owner-answer` rule flags any you
  miss, every run, until the issue's status moves.
- **A PR merged into discobox-ai/repostd's `main`** (a `gh-repostd` event):
  repocheck's `managed.repostd-latest` rule now fails every repository that
  pins repostd. The rule stays. Open a repostd-bump PR in each of those
  repositories right away (owner, 2026-12-30: "yes bump every repo now, or
  create PRs for it", "we just need to create PRs basically immediately").
  For each watched repository whose `go.mod` requires the repostd module:
  file `Bump repostd to <short sha>` with labels `type/chore` and
  `priority/high`, set its Status to Triaged (`scripts/factory item-status
  <repo>#<N> Triaged --apply`), and launch `scripts/factory launch next
  --repo <repo> --issue <N> --owner-go --apply`, citing that ruling. A bump
  needs no triage, and a New issue would get a triage box instead of
  delivery. The ruling is the owner's go for these
  bumps only, not for anything else. A bump is a plain dependency update: its
  PR goes through CI, review and the merge gate like any other.
- Only one pop at a time: never run a bare `discobox-monitor pop` while the
  stream is up, or it takes events away from the stream.
- While a box waiting on the owner is due to be paused (`workers`, Power),
  check it when it's due rather than waiting for an event.

**Re-arming.** The Monitor tool expires after 30 minutes. Re-arm it with the
same command straight away; events that came in meanwhile are still queued.
**Pipe nothing after `pop --follow` but real binaries** (2026-12-04,
discobox-ai/discobox#2075): in Claude Code's shell, `grep` is a shell
function (a ugrep shim), not GNU grep. It holds back the last line even with
`--line-buffered`, so each stream's last event was lost when the expiry
killed it (four on 2026-12-04). A filter stage is `command grep
--line-buffered …`, which runs `/usr/bin/grep`; check with `type <tool>`.
After each re-arm, run `scripts/factory heartbeat --apply` once in the
background anyway: it rebuilds from GitHub and the boxes whatever a lost
event would have told you.
**A missed re-arm stops the manager silently** (2026-11-09: 15 events sat
queued and a release validation started only when the owner asked). So the
loop also keeps a safety net: a CronCreate job every 10 minutes (prompt:
"watch: is the `discobox-monitor pop --follow` stream up? If not, re-arm it
now and handle what's queued"). It fires only when the loop is idle, which
is when a lapse goes unnoticed. Create it at start (`start-loop` §5).

## The heartbeat

The `heartbeat` monitor's output every 15 minutes, each Monitor expiry,
and each cron "watch:" turn are the heartbeat. Say nothing unless
something changed.

1. `CronList`: the safety net still exists.
2. Disk (`workers`, Disk).
3. `scripts/factory heartbeat --apply`: the `heartbeat` monitor runs it
   every 15 minutes, and its output is what you read here. Run it yourself
   only after a merge event, or when that monitor is down. One
   read of every box and each repository's GitHub state, then every rule
   (`factory/README.md` maps each to its `docs/gates.md` row). It acts on
   what is mechanical and prints one line per action:
   - `finished`: archives a worker whose PR merged or closed, or whose
     issue closed (owner, 2026-11-15), and closes an issue its PR merged
     without closing.
   - `triage-verdict`: applies a triage verdict newer than the issue's
     last Status change (its labels, and its Status) and retires the triage
     box (`triage-intake`). A decision or a critical is a `tell the owner`
     line; a duplicate or a fix found is a `check`.
   - `stuck-drafts`: wakes the box of a draft PR of ours whose checks have
     all finished, with the CI-done nudge (`workers`, Power; 2026-11-15:
     four green drafts sat 90 minutes after a lost sleep timer).
   - `conflict`, `ci-failed`: wake a sleeping worker whose green PR
     conflicts, or whose checks failed. Once per head, kept in
     `~/.local/state/discobox-manager/factory-wakes.json`.
   - `longlived`: starts each long-lived box that is down, one at a time,
     and types it the re-arm line (2026-11-24: all of them sat stopped
     after a restart, and nothing reached `In review`). Norm is left out: it
     sleeps 01:00–16:00 UTC by itself.
   - `skills`: copies `worker-skills/` into any running long-lived box
     whose skills differ and tells it to re-read them (Norm: copied only).
   - `pr-in-review`: keeps every open PR's Status at `In review` while it
     qualifies.
   - `pr-milestone`: gives each of our PRs its issue's milestone.
   - `needs-input`: moves the issue of a box tagged `needs-input` to
     `Needs input`.
   - No rule assigns anyone (owner, 2026-12-11; `docs/labels.md`,
     Assigned only when asked): `owner-attention` is gone.
   - `waiting-external` (owner, 2026-11-24): moves the issue off `Waiting
     external` when the outside party answers, and closes the issue after 30 days with none.

   While `workers.paused`, it wakes only `pausedExcept` issues' boxes;
   while `workers.stopped`, it starts nothing. A `refused` line is
   something the gates guard stopped; a `FAILED` line (and a non-zero exit)
   is a call that failed: read why.
4. **Act on every `check` line** the heartbeat printed: those are yours to
   judge.
   - `stale-in-progress` lines (`workers`, Reconcile): orphans, `ready`
     or untriaged issues with no box, unanswered comments, workers asleep
     mid-job.
   - `stuck-drafts` `held:` lines: a draft whose box is tagged `blocked` or
     `needs-input`, with no movement for 2 hours. Read the box's screen: if
     what it waited on has happened (the owner tagged, merged or answered;
     a run published), remove the tag and wake it with what changed.
     Otherwise leave it tagged; `manager-chat` names it, with what it waits
     on, when the owner asks. Whenever you see a blocker clear yourself,
     un-tag and wake that box then, not at the next sweep (2026-11-18: a PR
     sat 10 hours `blocked` after what it waited on had published).
   - `needs-input` lines: a topic comment to write, or a box and its issue
     that disagree.
   - `waiting-external` "unasked": post the comment that asks them.
   - `finished` lines about two PRs or a partial delivery.
   - "no box holds it" lines: launch the worker it names, within capacity.
   - `tell the owner` lines go to `manager-chat`.
5. `scripts/factory queue list` (`start-loop`, The to-do list).
