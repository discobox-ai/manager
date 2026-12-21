# Labels

Every open issue and PR in a watched repository has one **Status**: the
Status field of its item in the org-wide Factory project (discobox-ai,
project #5; Status in the Factory project, below). No Status, or `New`,
means new. Labels describe it: `type/*`, `priority/*`, `area/*` and the
others below stay labels. The `status/*` labels were the status until the
cutover (owner, 2026-12-16: "Can we just switch completely to project
mode?", then "Do it."). Since then no `status/*` label is read at all
(co-owner, 2026-12-19: "We should ignore labels in project mode and triage
based on the status", then "A"): an item not in the project yet is New, and
the `project-sync` rule adds it as New, for triage.

## Status — where it is

The manager sets an item's Status through `scripts/factory` (its rules,
`launch`, and `item-status <owner/repo#N> "<Status>" --apply` by hand);
people move cards in the project. Each option was a `status/*` label,
shown beside it.

| Status (was) | Means | Set by |
|---|---|---|
| `New` (no label) | New; triage starts | – |
| `Triaged` (`status/triaged`) | Scoped and labelled, waiting for priority or a slot | triage worker's verdict, applied by the manager |
| `Needs decision` (`status/needs-decision`) | The owner has to decide something before work starts; the issue says what | manager |
| `Needs input` (`status/needs-input`) | Its worker is waiting on the owner in the box (a question on its screen) | manager, from the box's `needs-input` tag or its screen |
| `Ready` (`status/ready`) | Go: the next free worker takes it, once it has a sponsor: the newest move to `Ready` was made by one of its assignees (owner, 2026-12-11: "The loop should only pickup issues that: 1. Has a person assigned. 2. One of the people assigned has put the status/ready label on the issue."; the label is now the project's Ready), or it's `test-only`, `type/flake`, or a bug the bot observed and filed (Sponsors, below) | an assignee, moving the card; the bot sets it only for test-only, flake or observed-bug work |
| `In progress` (`status/in-progress`) | A box of ours is working on it: launched, tagged `issue=N`, and named on the issue ("**In progress:** … discobox:///<id>") | manager, only through `scripts/factory launch` |
| `In review` (`status/in-review`) | Its PR is green, waiting for a person's review. On a PR: ready for review now (an ADR PR by its issue's assignee, the sponsor, or an owner; owner, 2026-12-11), the one status the owner looks for: out of draft, every check green, no merge conflict, and a Process check for its head, or, for an ADR PR, no Process check needed and a conflict allowed (owner, 2026-11-18, 2026-11-20); **and** its PR review at the head scored 90 or more, or the review is at an impasse (owner, 2026-12-09): the worker declared one, or it has had three reviews (owner, 2026-12-15). Kept by `scripts/factory heartbeat --apply` (`pr-in-review`) | manager |
| `Blocked` (`status/blocked`) | Waiting on something specific that isn't done: another issue or PR (linked), an owner action, an outside fix. A comment says what | manager (a worker asks the manager) |
| `Waiting external` (`status/waiting-external`) | Waiting on someone outside the project: a reporter's details, a vendor, an upstream fix. A comment **addresses them by @-mention** with the questions ("@login, could you …"), never only about them in the third person (owner, 2026-11-24). A reply from them moves it back to triage; 30 days with none closes the issue as not planned (owner, 2026-11-24). Kept by `scripts/factory heartbeat --apply` (`waiting-external`) | manager, when triage's `Next` is "needs … from the reporter" and the reporter is outside (the owner's, a co-owner's or the bot's own issue goes to `Needs input`), or the owner says so |
| `Paused` (`status/paused`) | Parked on purpose: nothing wrong, just not now (its milestone isn't being worked, the owner deferred it). A comment says why and what resumes it | manager |
| `Done` (closed) | Closed or merged. The factory sets it when it closes an issue, and `project-sync` sets any closed item left behind; the project has no workflow that does it | manager |

**In progress means a box, always** (owner, 2026-11-16). `scripts/factory launch`
sets it, only after the box exists, with a comment naming the box. Never set
it by hand: not when a decision unblocks an issue, not when you reopen one,
not while you mean to start a worker soon. Until the box is up, it's
`Ready`. When the box is retired or archived without the issue done, the
Status goes back to what the issue now is (`Ready`, `Blocked`, `Paused`,
`In review` if its PR is green), in the same step. A worker that takes over a box (`submit`,
adoption, a platform worker's job) gets the same comment naming where the
work is happening. The heartbeat's `stale-in-progress` rule lists any
in-progress issue with no live box of ours (`watch`).

**A Blocked or Paused Status never stands alone** (owner, 2026-11-09): when you
set either one, post a comment in the same step that says what it waits on,
with a link (`Blocked on discobox-ai/discobox#865` / `Paused: v0.20 work; the
owner is working v0.19.x only (2026-11-07). Resumes when v0.20 starts.`). When
the reason changes, comment again; when it clears, move it on and say so.
An issue or PR that waits on another one also links it in its body where the
template has room (`Depends on #N`).

## Status in the Factory project

Status moved from the `status/*` labels to the Status field of one org-wide
GitHub Project, discobox-ai's **Factory** (#5) (owner, 2026-12-16: "Org
wide, one-to-one, those labels are fine, turn off all automations and let
the factory do it, a new one"). It is one to one: no label is New,
`status/triaged` is Triaged, `status/ready` Ready, `status/in-progress` In
progress, `status/in-review` In review, `status/needs-input` Needs input,
`status/needs-decision` Needs decision, `status/waiting-external` Waiting
external, `status/blocked` Blocked, `status/paused` Paused; closed or merged
is Done. The project has no workflows: the factory alone sets it, and people
move cards. `type/*`, `priority/*` and `area/*` stay labels.

It went in three steps, each a switch in `manager.yaml` `github.project`:

1. **Off** (`statusWrite: false`, `statusSource: labels`): the labels.
   Nothing reads or writes the project.
2. **Dual write** (`statusWrite: true`): the labels are still the truth.
   Every status label the factory sets also sets the item's Status, adding
   it to the project first; closing an issue sets Done. The heartbeat's
   `project-sync` rule adds any open issue or PR missing from the project and
   sets back a Status that differs from its labels (a label put on by hand).
   `scripts/factory project-sync --apply` does every item at once, and sets
   closed and merged ones Done: the migration.
3. **Cutover** (`statusSource: project`; owner, 2026-12-16: "Can we just
   switch completely to project mode?", then "Do it."): now. Status is read
   from the project. The factory writes it there only, never a status
   label, and reads none (co-owner, 2026-12-19): an item not in the project
   yet is New, and `project-sync` adds it as New, whatever its labels say,
   so triage picks it up. A status label put on or taken off by hand
   changes nothing. A
   sponsor is whoever last moved the issue to `Ready` (its timeline's
   project Status changes; GitHub records the person who moved the card),
   not who put `status/ready` on.

When an item had two status labels (a PR paused on its own beside its
issue's copy), the project shows the most telling one: Paused, Blocked,
Needs decision, Needs input, Waiting external, In review, In progress,
Ready, Triaged.

**Reading and setting one by hand.** `scripts/factory item-status
<owner/repo#N>` prints an item's Status (or that it isn't in the project,
and its labels); `scripts/factory item-status <owner/repo#N> "<Status>"
--apply` sets it, adding the item first. The Status may be the option
(`In review`) or the label it was (`status/in-review`). The merge gate,
which holds the owner's credential, reads Status with its own query
(`worker-skills/merge-gate`, Reading an item's Status).

### The cutover, in order

Dual write must not run for long: with the labels the truth, `project-sync`
sets back any card a person moved (02eea9b turned it off when it would
have undone a move to Ready). So:

1. **Before turning dual write on**, run `scripts/factory project-sync`
   (a dry run, which works with the project off). Each "the project shows
   X, its labels Y" line will be set back to Y. Where X is a move a person
   made and the factory hasn't acted on yet (a card moved to `Ready` with
   no box on it), put the matching label on first, so the labels agree.
2. **Dual write on** (`statusWrite: true`, alone), pushed. Run
   `scripts/factory project-sync --apply`, then the dry run again: it must
   print nothing (0 changes).
3. **Cutover** (`statusSource: project`), pushed at once, with the skills
   that read Status, and `cutoverAt` set to the time of that push (after
   the realign). Status changes before `cutoverAt` are read from the
   labels' events, after it from the project's: the Status the migration
   and dual write set as the bot only copied the labels, and would
   otherwise restart every "since" (an owner's answer not yet acted on, a
   triage verdict, `Waiting external`'s 30 days, `Blocked`'s 3). The loop
   and the long-lived boxes (merge-gate, merge-queue, pr-check) re-read
   their skills.
4. **Clear the labels** after a day of clean running: take every
   `status/*` label off the open issues and PRs, so no one reads a stale
   one. They no longer count; `migrate-labels` still creates them for now.
   TODO: `scripts/factory project-sync --clear-labels [--apply]`, not built
   yet; until it is, it's a one-off by hand.

## Assigned only when asked

**The manager assigns no one unless an owner, a co-owner or a member of
the `triage` team asks** (the team added 2026-12-12: "allow members of the
triage group to talk to you to do triage work"; owner,
2026-12-11: "You should not assign anyone to an issue unless you are asked
to. For example, an owner or co-owner could ask you to assign a specific
issue to someone."). Assignment means ownership: the assignee sponsors the
work by moving it to `Ready` in the Factory project (Sponsors, below). A
team member's "I'll sponsor N" is a request to assign them and move it to
`Ready`; since the bot's own move sponsors nothing, the loop starts it with
`--owner-go` (the `start` skill, triage role). Moving the card themselves
sponsors it with nothing more. When one of them asks, `scripts/factory assign <owner/repo#N> <login>` does it; no
heartbeat rule assigns or unassigns anyone.

What waits on the owner is its Status, not an assignment: `In review`
(review and merge), `Needs input` (answer the worker in its box) and
`Needs decision` (the decision the issue states), with a line in
#factory. (Until 2026-12-11 the `owner-attention` rule
assigned the owner to everything carrying one of those; its old
assignments were left in place.)

**The owner answers by commenting** (owner, 2026-12-01: "how else would I
answer something that needs decision or input? I'm just going to add a
comment ... the comment needs to be read and understood"). A comment by the
owner on an issue at `Needs decision` or `Needs input`,
in GitHub or from their own UI, in any words, is their answer. Read it and
act on it as if they'd said it in chat: a decision moves the issue to the
status it implies, with one comment saying what happens next; an answer to
a worker's question is typed into the worker's box, which is woken; a
question back gets answered. Never ask them to restate it in another form.
The heartbeat's `owner-answer` rule flags any such comment until you act:
until the issue's last Status change or a comment by the bot is newer than it. So
when the answer leaves the status as it is (relayed to a worker, which asks
something new), say so in a comment. A worker's report posted under the
owner's account looks like their answer: comment the question it leaves
them.

## Review and merge

| Label | Means | Who sets it |
|---|---|---|
| `community` | A PR (or the issue filed for it) from outside the team, in the community review lane (owner, 2026-11-25; `community-review` worker skill) | manager |
| `no-automerge` | The merge gate (`worker-skills/merge-gate`) leaves the PR alone; the owner reviews and merges it. Set by the manager when a PR the gate could take shouldn't merge without the owner (e.g. a low merge score), removed only when the owner says | manager |
| `needs-rebase` | On a PR the owner approved: it conflicts with its base. The manager wakes its worker to rebase (`workers`, The merge bot) | the merge bot (`merge-queue`) |
| `auto-merged` | On a PR: the merge-gate box merged it, for the owner's audit (`manager.yaml` `autoMerge.label`) | the merge-gate box |

## Sponsors (owner, 2026-12-11)

Work starts only when a person sponsors it: an issue is picked up for
delivery or an ADR (`ready-launch`, `scripts/factory launch next`) only when
the newest move to `Ready` in the Factory project was made by one of its
current assignees, never the bot (`factory/src/sponsor.ts`, from the
issue's project Status changes, whose actor GitHub records as the person
who moved the card). The bot doesn't assign anyone unless an owner or
co-owner asks it to, so a person assigns and moves the card to `Ready`.
Triage stays automatic and ends at `Triaged`.

The one exception (owner, 2026-12-11: "the only exception should be 'any
change that only changes test code'"): an issue labelled `test-only`, which
only a triage verdict sets, may start with the bot's own move to `Ready`.
So may a flaky test's fix, `type/flake` (owner, 2026-12-16: "make flaky tests never need a sponsor and also immediately go through"): triage
moves a flake that's ready to deliver to `Ready`, and it starts with no
sponsor. And so may a bug the factory observed and filed itself (owner,
2026-12-21: "Fixes like this shouldnt need sponsorship and should get fixed
immediately. So issues reported through observation and filed
automatically", then "All bugs and that criteria you came up with is
good"): an issue the bot account opened, that triage labels `type/bug`, and
that Norm didn't file from someone's report (its body doesn't end `Filed by
Norm from a report on X.`), at any priority. Triage moves it to `Ready` when
it's ready to deliver, and it starts with no sponsor. A feature, a follow-up
or anything else the bot files still needs one.

The owner's own word stands in for a sponsor on one named issue (owner,
2026-12-11: "2270 continues"): when the owner or a co-owner says, in their
own words, that an issue's work goes ahead, the loop launches it with
`scripts/factory launch next --repo R --issue N --owner-go --apply`,
quoting them on the issue. With `--owner-go` an issue at `Triaged` starts
too, so its Status needn't be set by hand. Nobody else's word does,
and the heartbeat never uses `--owner-go`.

The bot otherwise sets `Triaged`, not `Ready`: triage ends there, and so
do issues the bot files. It may move an issue a person already sponsored
back to `Ready` (its blocker closed, its ADR merged, its box retired
mid-job): the sponsor is the newest person, not the bot, to move it to
`Ready`, so that keeps their sponsorship. On anything else the bot's own
move to `Ready` sponsors nothing, and the issue waits.

**The sponsor approves the ADR** (owner, 2026-12-11: "it is the assignee's
responsibility to review and approve the ADR. An owner approving it is also
a valid approval, but the main responsibility is the sponsor"). An issue
that needs a design gets its ADR in a PR of its own, which says `Part of
#N`. The issue's assignee reviews that PR and approves it at its head; an
owner's or co-owner's approval also counts. The merge bot merges it once
it's approved and green, and merging accepts the ADR. A deliver worker then
implements it in a second PR. There is no fast track that puts an ADR and
its code in one PR (owner, 2026-12-11: "Remove that. We don't want it
anymore."); an issue still labelled `adr-fast-track` is treated like any
other design issue.

An issue a box is already working on carries on (owner, 2026-12-11:
"Anything that is already being actively worked on can continue"). PR jobs
(rebase, fix-ci, a PR review) aren't issue pickups: unchanged.

| Label | Means | Who sets it |
|---|---|---|
| `test-only` | The fix changes only test code (tests, test data, and a DESIGN.md or REVIEW.md beside a test): may be delivered and merged without a sponsor | manager, from a triage verdict only |

## Tracking

| Label | Means | Who sets it |
|---|---|---|
| `tracking` | Tracks other issues or owner steps; no worker is started for it: a release status issue (`workers`, releases.md), a feature track's epic (`workers`, tracks.md), a release-validation tracking issue (owner, 2026-11-30). `scripts/factory launch next` never picks one, for triage or delivery, and the heartbeat lists none as "no box" | manager, or the owner by hand |

## type/*

`type/bug`, `type/feature`, `type/adr` (the issue is the decision itself),
`type/flake`, `type/chore`.

## Kept from before the migration

`area/*` (component), `platform/*` (macos, windows), `priority/low|medium|high|critical`.
`priority/*` is how the owner steers.

## Next up (owner, 2026-11-04)

What starts next, in four groups, each by
`priority/*` within it:

1. **Blockers:** `type/flake`, release-validation findings, anything that
   breaks CI, and anything blocking an issue in the release milestone.
2. **The release milestone** (`release.milestone` in `manager.yaml`, in
   `release.repo`): its issues, and the parts in other repositories
   `release.alsoIn` lists.
3. **The next release** (`release.next`): what the owner has decided to
   deliver, but after this release.
4. **Everything else already triaged**, including background streams the
   owner keeps out of the release (disco-vm drivers).

**The untriaged backlog waits** (owner, 2026-11-04): open issues that were
never triaged (Status `New`, filed before 2026-11-04) are triaged only
when a slot is free with nothing in groups 1-4 ready to start. A newly
filed issue is still triaged when it arrives (`triage-intake`).

What goes in `release.next`: an issue already triaged with a `priority/*`,
outside the current release, not a background stream, not waiting on an
owner decision. The manager moves those there itself and tells the owner.

A release is a GitHub milestone, created by the owner (the bot has Triage
and can only apply one). Its title is enough; it needs no description
(owner, 2026-11-04). A milestone can't hold another repository's issues, so
the release's parts elsewhere are listed in `release.alsoIn`. Don't ask for
milestones in other repositories: the owner wants one place to look (owner,
2026-11-05). Work deferred to the next release in another repository gets a
comment saying so, until releases become a GitHub Project across
repositories (discobox#693).

## Initiatives

A multi-issue effort (like discobox#42, disco-vm) is a tracking issue, not a
milestone (owner, 2026-11-01): one issue can span repositories, and its
comments carry the direction the owner sets. Its body lists the effort's
issues (as a task list, so GitHub shows progress) and links its ADRs; a
direction change is a comment on it. Each issue in the effort says
`Part of <repo>#<N>`.

## Linkage

- A box's tags are defined in the `worker` worker skill: `repo=<owner>/<name>`,
  `issue=<N>` and `job=<triage|adr|deliver|fix|rebase|adhoc|prototype|…>` (the full list: `workers`, Launch and `long-lived.md`) set by the
  manager at launch (an ad-hoc or prototype box gets its `issue` from `submit`); `pr=<P>`
  and one state tag (`needs-input`, `blocked`, `ready`) set by the
  box. Retired boxes are archived (`discobox rm`), not tagged.
- An implementation PR says `Closes #N`; an ADR PR says `Part of #N`.
- Issues are written as `## Today` / `## Wanted` / `## Done when`, citing files
  and ADRs, so a worker can start from the issue alone.

## Migration

A repository is **migrated** once it has every `status/*` and `type/*` label
above (the `status/*` labels are still created, though Status now lives
in the project). Until then the manager starts no triage in it (`gates.md`); a
`migrate-labels` worker plans the migration, the owner approves the plan in
its box, and it applies it.

The mapping from today's labels is in the `migrate-labels` worker skill, which
applies it (a worker can't read this repository, so the skill carries it).
