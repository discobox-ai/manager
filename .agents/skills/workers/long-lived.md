# Long-lived boxes

Part of the `workers` skill. These boxes run for days and are never
retired:

| Box | Launch | Tag | Credential |
|---|---|---|---|
| Merge gate (Auto-merge) | `scripts/factory launch merge-gate --repo discobox-ai/discobox --no-source -p '/merge-gate' --apply` | `job=merge-gate` | asks the owner for theirs |
| Merge bot | `scripts/factory launch merge-queue --repo discobox-ai/discobox --no-source -p '/merge-queue' --apply` | `job=merge-queue` | asks the owner for theirs |
| pr-check, one for every watched repository workers open PRs in: discobox, vm, hooks, repostd, review, site, tour, x, vz, release-validation (owner, 2026-12-08; x and vz added 2026-12-12: "can you change everything so those repos are included?"), and the security mirrors discobox-security, disco-security and vm-security (2026-12-29; launch binds them `github-security` and adds the security skill line). Every repository in manager.yaml but the manager's own gets one | `scripts/factory launch pr-check --repo discobox-ai/<repo> --job pr-check --no-source -p '/pr-check' --apply` | `job=pr-check` | `github-triage`, bound at launch |
| Norm; name it `Norm: hourly update` | `scripts/factory launch norm --repo discobox-ai/discobox --no-source -p '/norm' --apply` | `job=norm` | none, ever |

A feature track's merge box (`tracks.md`) follows the same rules while its
track is open.

Rules for all of them:

- **Never retire one.** None counts against `workers.max`.
- **They run Claude Code** (owner, 2026-12-07: "all workers to run codex
  harness, but we want manager and facotry process boxes to be claude"):
  `scripts/factory launch` gives them `workers.processHarness`, whatever
  `workers.harness` is. One running another harness is archived and
  relaunched.
- **They stay on this host** (owner, 2026-11-23): never the overflow pool,
  and never stopped for load (`workers`, Load and disk).
- **Gone, or its credential lapsed:** relaunch it, or tell `manager-chat`,
  which tells the owner in one line: "approve <box>'s credential". You never approve the owner's
  credential for the merge gate or the merge bot, and never approve any for
  Norm; the owner does.
- **Every start loses its watches** (a host restart, `/start` after a stop):
  type it one line to re-arm its watch per its skill and rescan, and check
  it acts on it (`start` §3c). Norm sleeps 01:00–16:00 UTC by itself;
  that's normal.
- **Don't watch twice:** none of them should poll what the manager's own
  monitors already watch at a short interval (`watch`, Intervals). The
  exception is the merge gate and the merge bot (owner, 2026-12-10: "why
  don't they just monitor PR events?"): each watches its repositories'
  PRs with `github-repo` at 30 seconds, whose probes are conditional and
  cost nothing while nothing changed, instead of polling the REST API every
  2 minutes.

## Auto-merge: the merge gate (owner, 2026-11-14)

The owner: "only auto merge PRs from ibuildthecloud-bot. VERY IMPORTANT."
The bot is now `discobox-bot` (owner, 2026-12-16), and `ibuildthecloud-bot`
counts too until its open PRs have merged (`github.formerBots`): the rule
means the bot account, either login, each from its own fork.
The owner takes responsibility for what it merges. `manager.yaml`
`autoMerge` holds the settings; `enabled: false` stops it at once.

- **It asks for the `github-bot-merge` secret** (co-owner, 2026-12-21: "Switch all the places we reference the `github` secret to use the `github-bot-merge` secret"): only a person approves it, and it is never delegated to the manager (owner: "The merge scope one we didn't want to give permissions to use/delegate to norm. The box could request it and a human would have to approve."), narrowed to merge, label, comment
  and read in its repositories (its skill's §1). Since 2026-12-19 that
  secret is discobox-bot's token, and the gate merges as discobox-bot
  (co-owner, 2026-12-19: "Merge at discobox-bot"). It reads each issue's and PR's Status from the Factory
  project, so the token behind it must read org projects (`read:project`); a gate that can't read
  the project refuses every merge and tags itself `blocked` saying so:
  tell the owner.
- **It merges only test-only PRs** (owner, 2026-12-11: "you can merge a
  PR once a person assigned to the issue has approved (or the owner or a
  co-owner has approved)" and "Test-only is the only exception"). Every
  other bot PR it still gates and comments on ("gated: waiting for a
  person's approval"), and the merge bot merges it after that approval.
  An ADR PR is never the gate's: its sponsor, the issue's assignee, or an
  owner approves it, and the merge bot merges it (owner, 2026-12-11: "it is
  the assignee's responsibility to review and approve the ADR. An owner
  approving it is also a valid approval").
- **It watches its repositories itself** (owner, 2026-11-14): you don't
  send it PRs. In discobox and vm it considers only a PR with a Process
  check for its head (from the pr-check boxes), by `autoMerge.author` (or a
  `github.formerBots` login), whose every referenced issue was opened by
  `ibuildthecloud` or a bot login, and never an ADR or feature-track PR.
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
  for the owner; give the reason with it when you tell them. A "needs a rebase"
  refusal wakes its worker (`workers`, Rebases); the gate sees the new head
  by itself.
- **The owner's audit is the `auto-merged` label.** Never remove it, never
  add it by hand.

## The merge bot (owner, 2026-11-16; a plain merge bot since 2026-11-25)

It merges what the owner approved: "if everything is green just merge or
label with needs rebase ... simple is good" (owner, 2026-11-25). GitHub's
merge queue and auto-merge are not used.

- **It asks for the `github-bot-merge` secret**, API only, approved by a person; no git push. It merges as
  discobox-bot (co-owner, 2026-12-19: "Merge at discobox-bot").
- **It runs one script** (`worker-skills/merge-queue/merge-bot`) whenever
  a watched PR changes, and every 15 minutes as a fallback. A PR approved
  by the owner, a co-owner or an assignee of the issue it closes or is
  `Part of` (an ADR PR's sponsor; owner, 2026-12-11) that is green, out of
  draft and
  conflict-free is merged (rebase). A conflict is labelled `needs-rebase`. A
  head whose patch differs from the approved commit's gets one
  "re-approve" comment. Changing the policy means changing that script.
- **`needs-rebase`:** wake that PR's worker to rebase at once (`workers`,
  Rebases).
- **Status `Blocked`** (a check failed after approval): wake its worker to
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
- Its merges are retired like owner merges (`workers`, Retire). A "Review
  and merge" stays what you tell the owner: approving on GitHub is how the
  owner merges.

## The pr-check boxes (owner, 2026-11-18)

They take the process check off the loop. Every repository the bot opens
PRs in has one (owner, 2026-12-08: 11 PRs in six repositories without one
never got a Process check, so never reached the owner); the heartbeat's
`process-unchecked` rule flags a repository that lacks one. Bound `github-triage` (read and
comment, as the bot), so you launch them without the owner. Until a missing
one is back, do that repository's checks yourself (`github`, The process
comment).

- **It watches by itself,** and checks a bot PR only when it's out of draft,
  every check is green and it has no merge conflict. It posts the Process
  check for the head (the format merge-gate parses), or `**Process check:
  missing**` with what the worker must fix. It skips ADR PRs.
- **Your part** is in `github`, The process comment.

## PR reviews replace the merge-score boxes (owner, 2026-12-08)

The long-lived merge-score boxes are gone. A PR ready for review (green, no
conflict, its Process check) gets one `pr-review` box (`worker-skills/pr-review`).
It posts `**Merge score** at <sha>: **<n>/100 · <verdict>**` and powers
off. A new head, or its worker's Response to merge score, wakes the same box
for a follow-up review (owner, 2026-12-15: "we were supposed to continue
with the same box for follow up reviews"). The PR moves to
`In review` only at 90 or more, or at an impasse (owner,
2026-12-09). The heartbeat launches the first review itself (its
`pr-review` rule queues `factory launch pr-review --repo R --pr P` for the
background launch runner; owner, 2026-12-09), wakes the box for each later
one, and retires these boxes when their PR closes. Don't launch reviews by
hand as well.

- **Your part:** the score isn't a gate. When the owner asks about the PR,
  give it after the gate's refusal reason: `score <n>/100 <verdict>,
  <concern>: <its first sentence>`. To review again when the owner asks,
  wake the PR's `pr-review` box with "look again"; launch one only when it
  has none.
- **Below 90** (owner, 2026-12-09): the heartbeat's `score-low` rule wakes
  the PR's worker to address the review (deliver-issue §6); you don't. Its
  push or Response brings a follow-up review, round after round, until 90 or
  an impasse: the worker's `Impasse:` line, or three reviews with the latest
  at the head, whatever the scores (owner, 2026-12-15: "yeah 3 rounds").

## Norm's hourly update (owner, 2026-11-18)

A box with Norm's personality that turns the factory's snapshots into an
hourly post on X. Bound nothing: it gets no X or GitHub credential from you.

- **Every 15 minutes** (owner, 2026-11-18: Norm posts hourly, but a status
  update stays within 15 minutes). One CronCreate job, prompt "norm: send the
  snapshot", at :07, :22, :37 and :52, created at start beside
  main-install's (`start-loop` §5) and kept. The :37 one is the **hourly**
  snapshot Norm posts from; the other three are **status** snapshots it only
  reads.
  Each run is `scripts/factory norm send --apply` (`scripts/factory norm
  snapshot` prints one, read-only). It builds the snapshot from the last
  hourly one's end (`norm-last`),
  skips 01:00–16:00 UTC (Norm sleeps), sends a status snapshot only if it
  changed since the last one sent (`norm-sent.md`; owner, 2026-11-19), always
  sends the :37 one and moves `norm-last`, and finds Norm's box by its
  `job=norm` tag. State is in `~/.local/state/discobox-manager/`.
  - **The owner's words:** when `manager-chat` relays something the owner
    said, append it to `norm-owner-words.md` there, one line each, leaving
    out anything private (box ids, credentials, private repositories, other
    people's names). The next send adds them under `## What the owner told
    the manager` and empties the file.
- **Posting and replying** (owner, 2026-11-18: "I don't want to have to
  confirm the posts"): Norm posts its own pick each hour and replies to
  mentions within its skill's limits (50 replies an hour, its only cap, and
  a fixed list it never replies to). The owner stops it by typing `stop
  posting` or `stop replying` into its box. You never type those or anything
  else into Norm's box except snapshots, and never approve its `x-norm`
  request (an `oauth` secret the owner created with
  `worker-skills/norm/x-oauth-login`, and runs again if Norm's login stops
  renewing).

## Keeping skills current (2026-11-25)

A box installs its skills once, at launch, so a long-lived box would
follow the skills it started with (the merge bot once ran a four-day-old
skill; on 2026-11-30 every one was 20 skills behind, because copying them
in was a step to remember after each push). Nobody has to remember it now:

- **Every heartbeat**, the `skills` rule compares each running long-lived
  box's skills with `worker-skills/` and, for a box that differs, copies
  them in and types it one line to re-read its skill and the worker skill.
  Norm's are copied with nothing typed; it follows them from its next start.
- **Every start of a long-lived box** (`start-boxes`, the `longlived`
  rule) copies them in before the re-arm line, which says to re-read them.
- Both copy only when this checkout's `worker-skills/` is exactly
  `origin/main`'s; otherwise the heartbeat prints a `check` saying why.

A worker on a short job keeps what it launched with, unless the change is
about its job: then `scripts/factory refresh-skills --apply <id>` and tell
it.
