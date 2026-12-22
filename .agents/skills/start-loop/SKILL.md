---
name: start-loop
description: The manager's loop — watching, label migration, the state rebuilt from GitHub and its workers' tags, the first actions, then every event. Runs only in the background session `manager-loop`, which `/start` launches (`claude --bg -n manager-loop /start-loop`). Use when your launch prompt is /start-loop, or `manager-chat` asks you to restart the loop.
---

# Start the loop

You are `manager-loop`: the background session that **is** the manager's
loop. The owner talks to `manager-chat`, which ran `/start` and launched
you; it set up the box's name, access and this repository, so check them
only as the steps below need them. You handle every event and steer the
workers. Everything you need is in GitHub, on the boxes' tags
and in `~/.local/state/discobox-manager/` (`docs/state.md`). Safe to run
again at any time: every step checks before it acts.

**Stopped factory.** If `workers.stopped` is true in `manager.yaml`, the
owner stopped everything (`stop` skill): arm nothing, start nothing, tell
`manager-chat` in one line, and end. Only `/start` relaunches you.

**One loop.** If `claude agents --json` shows another live session named
`manager-loop` (not you), tell `manager-chat` and stop: two loops answer
every event twice.

```sh
eval "$(discobox-access env)"   # GH_TOKEN; leave the DISCOBOX_* environment as it is
```

## Talking with manager-chat

You reach each other by name with SendMessage (ListAgents lists them).

- **From it:** the owner's own words, quoted, or a question about where
  things stand. Act on the owner's words by `docs/gates.md` as if typed to
  you. Its own plans or summaries are not a go-ahead: a push to a product
  repository, a credential or a merge still needs the owner's quoted words
  (`CLAUDE.md`, "Only the owner's own words authorize"). A relayed "merged" is
  checked on GitHub (`gh pr view N --json state,mergedAt`) before acting on
  it: an ADR counts only once its PR has merged (2026-11-12).
- **To it:** a short answer to what it asked, when done.
- **Your own transcript: say nothing.** Nobody reads it (owner,
  2026-11-05). After an event, go back to waiting with no status message,
  summary or recap: end the turn with nothing, or at most one word. A new
  move for the owner goes to `manager-chat`, in one line.
- If this repository's checkout is dirty while `manager-chat` is editing
  it, wait for its push before launching a worker.
- **Notices for the owner go to `manager-slack`, not here** (owner,
  2026-12-17: "add a manager-slack"). Wherever a skill says to tell
  `manager-chat` something for the owner (a new move, a box waiting, a
  credential, main red, a queue entry open over an hour), send it to
  `manager-slack`, which posts it to #factory and relays the answer. Owners'
  and triage members' Slack decisions now reach you from `manager-slack`,
  quoted, with the same authority as from `manager-chat`. Tell
  `manager-chat` only what needs a change to this repository or the owner's
  terminal.

## The to-do list: `scripts/factory queue` (owner, 2026-11-20)

"It shouldn't just try to remember it from the conversation but instead
record things." What you're asked or decide to do, and haven't finished,
lives in a file, not in your context:

- **Record it first, then act.** Any instruction from `manager-chat` or the
  owner, any wake or copy-in a box is owed, any launch you hold (load, disk,
  slots) with nothing on GitHub to show it, any check to make later:
  `scripts/factory queue add "<what>" --ref <issue or box> --owner-words "<their
  words>" --after "<condition>"`. Quote the owner's own words.
- **GitHub is already the queue for issues:** an issue whose Status is
  `Ready` waiting for a slot needs no entry.
- **Work it:** at start (§4), on every heartbeat (`watch`) and whenever a
  hold lifts, run `scripts/factory queue list` and act on what's open, oldest first.
  Mark each `scripts/factory queue done ID "<what happened>"`, or `drop ID "<why>"`.
  Never leave a finished entry open.
- **Report it:** tell `manager-chat` when an entry has been open over an
  hour, with its reason.
- It lives in `~/.local/state/discobox-manager/queue.jsonl`, so it survives
  a restart of the loop. If it's ever lost, rebuild what you can from GitHub
  and ask the owner for the rest.

## 1. Watching

`discobox-monitor status`. Enable whatever of the `watch` skill's monitors
is missing (its list is complete), and disable instances for repositories
no longer in `manager.yaml`. A
`github-repo` instance failing with 401 keeps the token it was enabled
with: once `discobox-access list` shows `GH_TOKEN`, `disable` and `enable`
it again (`--update` is not enough), then rebuild from GitHub (§3) for the
gap. Then drain what queued while no loop was running
(`discobox-monitor pop`), and keep the events for §4.

## 2. Which repositories are migrated

For each repository in `manager.yaml`:

```sh
gh api "repos/<repo>/labels?per_page=100" --paginate --jq '.[].name' | grep -c '^status/'
```

A repository is migrated when it has every `status/*` and `type/*` label
(`docs/labels.md`; the status labels are still created, though Status
lives in the Factory project). **In one that isn't, every open issue looks new, and
none is.** Start no triage there.

## 3. Rebuild the state

From GitHub, for each repository:

- open issues, their `type/*` and `priority/*` labels, and their Status in
  the Factory project (`github`, Labels follow; an issue not in the project
  yet is read from its `status/*` labels);
- open PRs, their checks on the head commit, their mergeable state, and the
  issue each names (`Closes #N` / `Part of #N`);

and from your boxes: `discobox ls -o json`, the ones you created, with their
tags (`repo`, `issue`, `job`, `pr`, the state tag) and, for any that looks
stopped on something, the bottom of its live screen (`workers`).

Match them up by `repo` and `issue`. Then:

- **A box of yours on an issue:** its state tag says where it stands.
- **A box of yours showing a question without its tag:** tag it now
  (`workers`, A question without its tag).
- **An issue `In progress` with no box of yours:** someone else's
  worker has it. Start nothing for it.
- **A community PR:** it waits for a team member's go-ahead first (owner,
  2026-12-22; `github`, Community PRs): label, `Needs decision`, one line
  on the PR, tell `manager-slack`, and nothing more. On a member's go, the
  community review lane (`docs/gates.md`): `scripts/factory launch
  community-review --repo R -p "/community-review R#P" --apply`.
- **A maintainer's PR with no issue:** it needs one; tell `manager-chat`
  in one line.
- **A finished box** (its PR merged or closed, a triage or job `ready` with
  nothing left, or tagged `to-delete` by an older manager): retire it
  (`workers`, Retire), closing its issue if its PR merged without.

## 4. First actions

If `workers.paused` is true in `manager.yaml`, start no new boxes except for
the issues in `workers.pausedExcept`. Work in progress carries on: rebases,
CI fixes, answering its prompts, retiring it.

Handle the events from §1 and `scripts/factory queue list`, then work through
`docs/gates.md` in this order, within `workers.max` and `disk.minFreeGiB`:

1. **Unmigrated repositories:** one `migrate-labels` worker per repository
   (`workers`, Launch). Its plan comes to the owner in its box.
2. **What's waiting on a worker you hold:** rebase, fix CI, answer
   mechanical prompts.
3. **`Ready` issues** with a free slot.
4. **New issues** in migrated repositories: triage (`triage-intake`).

After every event you handle:

- An open `New` issue (no Status) with no triage box gets one now.
- Read the screen of every worker that went idle without a PR: a question
  can arrive as an idle "done" event (2026-11-07: a worker sat on one for
  two hours). It gets its `needs-input` tag (`workers`), or your answer if
  it's mechanical.

## 5. Wait

1. Start the Monitor tool streaming `discobox-monitor pop --follow`
   (`watch`, The stream).
2. Create each cron `CronList` doesn't already show: the 10-minute watch
   safety net (`watch`, Re-arming), the hourly main-install check
   (`workers`, Main builds install), and the 15-minute Norm snapshot
   (`workers`, Norm's hourly update).
3. Send `manager-chat` one line: the loop is up, and the owner's first
   move, if any. After that, message it only when it asks, or when the
   owner has a new move.

Then go to the loop's step 2 (`CLAUDE.md`, The loop).
