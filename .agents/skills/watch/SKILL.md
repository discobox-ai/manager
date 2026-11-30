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
  discobox-monitor enable github-repo --name gh-$r-work -o repo=discobox-ai/$r -o author=ibuildthecloud-bot -o branch=main -o interval=2m
done
```

**Intervals** (2026-11-18: the bot's 5000 REST calls an hour, shared by
every box, ran out twice with every instance at 1 minute): discobox and vm
at 1m (`-work` 2m); site and release-validation 5m; every other repository
10m, both instances. Set them with `enable --update`. Never have a second
box (a long-lived box, a prototype) watch what these already watch at a
short interval. When the bot runs out again, measure before guessing:
`x-ratelimit-used` from a cheap GET every 5 minutes.

```sh
# Workers: state, primary terminal busy/idle, secret requests.
discobox-monitor enable discobox-box --name workers -o created-by=me
# Disk.
discobox-monitor enable command --name disk -o cmd='df -BG --output=avail / | tail -1' -o every=5m
```

A `pr-labels` command monitor also runs `scripts/pr-review-labels --apply`
every 5 minutes.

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
- A comment on an issue carrying `status/waiting-external`: run
  `scripts/waiting-external --apply` then, not at the heartbeat, and
  re-triage the issue or wake its box.
- Only one pop at a time: never run a bare `discobox-monitor pop` while the
  stream is up, or it takes events away from the stream.
- While a box waiting on the owner is due to be paused (`workers`, Power),
  check it when it's due rather than waiting for an event.

**Re-arming.** The Monitor tool expires after 30 minutes. Re-arm it with the
same command straight away; events that came in meanwhile are still queued.
**A missed re-arm stops the manager silently** (2026-11-09: 15 events sat
queued and a release validation started only when the owner asked). So the
loop also keeps a safety net: a CronCreate job every 10 minutes (prompt:
"watch: is the `discobox-monitor pop --follow` stream up? If not, re-arm it
now and handle what's queued"). It fires only when the loop is idle, which
is when a lapse goes unnoticed. Create it at start (`start-loop` §5).

## The heartbeat

Each Monitor expiry, and each cron "watch:" turn, is the heartbeat. Run
these; each is a rule you run, not a judgement you make. Say nothing unless
something changed.

1. `CronList`: the safety net still exists.
2. Disk (`workers`, Disk).
3. `scripts/stuck-drafts --wake` (also after every `scripts/table sync`):
   starts the box of each open draft PR of ours whose checks have all
   completed and whose box isn't running, and types the CI-done nudge
   (`workers`, Power). A sleep timer can be lost across a server restart
   (2026-11-15: four green drafts sat 90 minutes). It also lists, without
   waking, drafts whose box is tagged `blocked` or `needs-input` with checks
   done and no movement for 2 hours (`held:`). For each, read the box's
   screen: if what it waited on has happened (the owner tagged, merged or
   answered; a run published), remove the tag and wake it with what changed.
   Otherwise make sure the table says what it waits on. And whenever you see
   a blocker clear yourself, un-tag and wake that box then, not at the next
   sweep (2026-11-18: a PR sat 10 hours `blocked` after what it waited on
   had published).
4. `scripts/finished-boxes --retire`: archives every worker box whose PR
   merged or closed, or whose issue closed with no PR (owner, 2026-11-15).
5. `scripts/stale-in-progress` (`docs/labels.md`, In progress means a box).
6. `scripts/reconcile`: act on every line (`workers`, Reconcile).
7. `scripts/waiting-external --apply` (owner, 2026-11-24): an issue waiting
   on an outside party loses the label when they answer, and closes after
   30 days with no reply.
8. `scripts/longlived-check`: every long-lived box is running (`workers`,
   `long-lived.md`). Norm is left out: it sleeps 01:00–16:00 UTC by itself.
   Each box it lists gets started, one at a time, and a line to re-arm its
   watch (2026-11-24: all of them sat
   stopped after a restart, and nothing reached in-review).
9. `scripts/pr-review-labels --apply`, and fix each issue it lists.
10. `scripts/table sync` and `scripts/table slots` (`table`).
11. `scripts/queue list` (`start-loop`, The to-do list).
