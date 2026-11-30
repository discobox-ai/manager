# Long-lived boxes

Part of the `workers` skill. These boxes run for days and are never
retired:

| Box | Launch | Tag | Credential |
|---|---|---|---|
| Merge gate (Auto-merge) | `scripts/launch merge-gate --repo discobox-ai/discobox --no-source -p '/merge-gate'` | `job=merge-gate` | asks the owner for theirs |
| Merge bot | `scripts/launch merge-queue --repo discobox-ai/discobox --no-source -p '/merge-queue'` | `job=merge-queue` | asks the owner for theirs |
| pr-check, one each for discobox and vm | `scripts/launch pr-check --repo discobox-ai/<repo> --job pr-check --no-source -p '/pr-check'` | `job=pr-check` | `github-triage`, bound at launch |
| merge-score, one each for discobox and vm; name it `Merge score: <repo>` | `scripts/launch merge-score --repo discobox-ai/<repo> --job merge-score --no-source -p '/merge-score'` | `job=merge-score` | `github-triage`, bound at launch |
| Norm; name it `Norm: hourly update` | `scripts/launch norm --repo discobox-ai/discobox --no-source -p '/norm'` | `job=norm` | none, ever |

A feature track's merge box (`tracks.md`) follows the same rules while its
track is open.

Rules for all of them:

- **Never retire one.** None counts against `workers.max`.
- **They stay on this host** (owner, 2026-11-23): never the overflow pool,
  and never stopped for load (`workers`, Load and disk).
- **Gone, or its credential lapsed:** relaunch it, or put "approve
  <box>'s credential" on the table. You never approve the owner's
  credential for the merge gate or the merge bot, and never approve any for
  Norm; the owner does.
- **Every start loses its watches** (a host restart, `/resume`, a stop):
  type it one line to re-arm its watch per its skill and rescan, and check
  it acts on it (`recover` §4). Norm sleeps 01:00–16:00 UTC by itself;
  that's normal.
- **Don't watch twice:** none of them should poll what the manager's own
  monitors already watch at a short interval (`watch`, Intervals).

## Auto-merge: the merge gate (owner, 2026-11-14)

The owner: "only auto merge PRs from ibuildthecloud-bot. VERY IMPORTANT."
The owner takes responsibility for what it merges. `manager.yaml`
`autoMerge` holds the settings; `enabled: false` stops it at once.

- **It asks the owner for their own credential**, narrowed to merge, label,
  comment and read in its repositories (its skill's §1).
- **It watches its repositories itself** (owner, 2026-11-14): you don't
  send it PRs. In discobox and vm it considers only a PR with a Process
  check for its head (from the pr-check boxes), by `autoMerge.author`, whose
  every referenced issue was opened by `ibuildthecloud` or
  `ibuildthecloud-bot`, and never an ADR or feature-track PR.
- **release-validation run PRs** (owner, 2026-11-15): it merges a
  `validate: …` PR there, whatever its verdict, by its own gates
  (`merge-gate` §2c). Those need no Process check. Merging one accepts the
  run, so its report and timing still go to the owner (`releases.md`). The
  owner merges every other release-validation PR.
- **Stopping it:** when `autoMerge.enabled` turns false or the owner says
  stop, type into the box to stop watching; tell it to start again when it
  turns back on.
- **Its reports** are its "Merge gate" PR comments, which your GitHub watch
  sees. `Merged …`: the PR is in main, labelled `auto-merged`. Retire as for
  any merge (`workers`, Retire), and note it in the next status to the owner
  ("auto-merged: …"). `Refused …: <gate>`: the PR stays "Review and merge"
  for the owner, with the reason in the row's `doing`. A "needs a rebase"
  refusal wakes its worker (`workers`, Rebases); the gate sees the new head
  by itself.
- **The owner's audit is the `auto-merged` label.** Never remove it, never
  add it by hand.

## The merge bot (owner, 2026-11-16; a plain merge bot since 2026-11-25)

It merges what the owner approved: "if everything is green just merge or
label with needs rebase ... simple is good" (owner, 2026-11-25). GitHub's
merge queue and auto-merge are not used.

- **It asks the owner for their own credential**, API only; no git push.
- **It runs one script** (`worker-skills/merge-queue/merge-bot`) every two
  minutes. A PR the owner approved that is green, out of draft and
  conflict-free is merged (rebase). A conflict is labelled `needs-rebase`. A
  head whose patch differs from the approved commit's gets one
  "re-approve" comment. Changing the policy means changing that script.
- **`needs-rebase`:** wake that PR's worker to rebase at once (`workers`,
  Rebases).
- **`status/blocked`** (a check failed after approval): wake its worker to
  fix it.
- **"Merge bot: already on main"** on a PR: its commits landed but GitHub
  left it open (a merge during an outage). Close it with the issues API
  (`PATCH repos/<repo>/issues/<P> state=closed`) and a comment naming the
  commits, then retire as for any merge.
- **An approved PR that isn't going in says why on the PR** (owner,
  2026-11-21: a held PR's reason was only in a chat between sessions).
  Whenever the bot or you hold, skip or delay a PR the owner approved (the
  approval is at an older commit than the head, a design contradiction, an
  ordering rule, a CI wait), post one plain comment on it: what it waits
  for, the approved commit versus the head if that's it, and what the owner
  (or which box) has to do. Update it if the reason changes.
- Its merges are retired like owner merges (`workers`, Retire). "Review and
  merge" rows stay as they are: approving on GitHub is how the owner merges.

## The pr-check boxes (owner, 2026-11-18)

They take the process check off the loop. Bound `github-triage` (read and
comment, as the bot), so you launch them without the owner. Until a missing
one is back, do that repository's checks yourself (`github`, The process
comment).

- **It watches by itself,** and checks a bot PR only when it's out of draft,
  every check is green and it has no merge conflict. It posts the Process
  check for the head (the format merge-gate parses), or `**Process check:
  missing**` with what the worker must fix. It skips ADR PRs.
- **Your part** is in `github`, The process comment.

## The merge-score boxes (owner, 2026-11-19)

They score in-review PRs the merge gate refused, so the owner knows what to
read first. Bound `github-triage`, so you launch them without the owner. A
relaunched one backfills what it missed.

- **It watches by itself.** It scores a bot PR that's in review and that the
  merge gate refused at its current head, once per head, and on start every
  such PR already open. It posts `**Merge score** at <sha>: **<n>/100 ·
  <verdict>** (concern: …)` with the justification. It merges, labels and
  decides nothing.
- **Your part:** put the score in the PR's row, after the gate's refusal
  reason: `doing` gets `score <n>/100 <verdict>, <concern>: <its first
  sentence>` (`scripts/table set KEY doing=…`). The rank and Your move don't
  change: the score isn't a gate. An amended score goes in the row like a
  new one. To rescore a PR when the owner asks, type `Rescore #<P>` into its
  repository's box.
- **Below 30 (don't merge as is):** wake the PR's worker with one line,
  "merge-score says don't merge as is; answer it (deliver-issue §6)". That's
  all: the worker answers on the PR, and the box amends its own score (its
  §5b; owner, 2026-11-19: keep this off the loop).

## Norm's hourly update (owner, 2026-11-18)

A box with Norm's personality that turns the factory's snapshots into an
hourly post on X. Bound nothing: it gets no X or GitHub credential from you.

- **Every 15 minutes** (owner, 2026-11-18: Norm posts hourly, but a status
  update stays within 15 minutes). One CronCreate job, prompt "norm: send the
  snapshot", at :07, :22, :37 and :52, created at start beside
  main-install's (`start-loop` §5) and kept. The :37 one is the **hourly**
  snapshot Norm posts from; the other three are **status** snapshots it only
  reads.
  1. `scripts/hourly-snapshot "$(cat ~/.local/state/discobox-manager/norm-last 2>/dev/null)" > /tmp/norm-<UTC time>.md`
     (from the last hourly snapshot's end, so a status snapshot covers the
     hour so far; an hour ago when there's none). Then append `## What the
     owner told the manager` with the owner's own words that `manager-chat`
     relayed to you since the last one, one line each, leaving out anything
     private (box ids, credentials, private repositories, other people's
     names). Omit the section if there were none.
  2. **A status snapshot (:07, :22, :52) goes only if something changed**
     (owner, 2026-11-19): compare it, without its first line (the time
     window), against the last one you sent,
     `~/.local/state/discobox-manager/norm-sent.md`. Same: send nothing. The
     :37 one always goes. Whenever you send one, save it there.
  3. `discobox cp /tmp/norm-<time>.md <norm box>:norm/inbox/<time>.md`
     (make `~/norm/inbox` with `discobox exec` the first time), then type
     `New snapshot: ~/norm/inbox/<time>.md` at :37, or `Status update:
     ~/norm/inbox/<time>.md` at the other three, and Enter. Start the box
     first if it's paused.
  4. At :37 only, write the snapshot's end time to `norm-last`.
- **Posting and replying** (owner, 2026-11-18: "I don't want to have to
  confirm the posts"): Norm posts its own pick each hour and replies to
  mentions within its skill's limits (50 replies an hour, its only cap, and
  a fixed list it never replies to). The owner stops it by typing `stop
  posting` or `stop replying` into its box. You never type those or anything
  else into Norm's box except snapshots, and never approve its `x-norm`
  request (an `oauth` secret the owner created with `scripts/x-oauth-login`).

## Keeping skills current (2026-11-25)

A box installs its skills once, at launch, so a long-lived box follows the
skills it started with (the merge bot once ran a four-day-old skill).
**Whenever a push changes `worker-skills/`**, run `scripts/refresh-skills`
(it copies the current skills into every running long-lived box) and type
each box it reports `updated` one line: "Your skills were updated: re-read
~/.claude/skills/<its skill>/SKILL.md and the worker skill, and follow them
from now on." A worker on a short job keeps what it launched with, unless
the change is about its job: then refresh that box too
(`scripts/refresh-skills <id>`) and tell it.
