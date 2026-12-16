# Labels

Every open issue in a watched repository has exactly one `status/*` label (or
none, which means new). The other groups describe it.

## status/* — where it is

| Label | Means | Set by |
|---|---|---|
| (none) | New; triage starts | – |
| `status/triaged` | Scoped and labelled, waiting for priority or a slot | triage worker's verdict, applied by the manager |
| `status/needs-decision` | The owner has to decide something before work starts; the issue says what | manager |
| `status/needs-input` | Its worker is waiting on the owner in the box (a question on its screen) | manager, from the box's `needs-input` tag or its screen |
| `status/ready` | Go: the next free worker takes it, once it has a sponsor: the newest `status/ready` was put on by one of its assignees (owner, 2026-12-11: "The loop should only pickup issues that: 1. Has a person assigned. 2. One of the people assigned has put the status/ready label on the issue."), or it's `test-only` or `type/flake` (Sponsors, below) | an assignee; the bot sets it only for test-only or flake work |
| `status/in-progress` | A box of ours is working on it: launched, tagged `issue=N`, and named on the issue ("**In progress:** … discobox:///<id>") | manager, only through `scripts/factory launch` |
| `status/in-review` | Its PR is green, waiting for a person's review. On a PR: ready for review now (an ADR PR by its issue's assignee, the sponsor, or an owner; owner, 2026-12-11), the one label the owner looks for: out of draft, every check green, no merge conflict, and a Process check for its head, or, for an ADR PR, no Process check needed and a conflict allowed (owner, 2026-11-18, 2026-11-20); **and** its PR review at the head scored 90 or more, or the review is at an impasse (owner, 2026-12-09): the worker declared one, or it has had three reviews (owner, 2026-12-15). Kept by `scripts/factory heartbeat --apply` (`pr-in-review`) | manager |
| `status/blocked` | Waiting on something specific that isn't done: another issue or PR (linked), an owner action, an outside fix. A comment says what | manager or worker |
| `status/waiting-external` | Waiting on someone outside the project: a reporter's details, a vendor, an upstream fix. A comment **addresses them by @-mention** with the questions ("@login, could you …"), never only about them in the third person (owner, 2026-11-24). A reply from them takes it off and back to triage; 30 days with none closes the issue as not planned (owner, 2026-11-24). Kept by `scripts/factory heartbeat --apply` (`waiting-external`) | manager, when triage's `Next` is "needs … from the reporter" and the reporter is outside (the owner's, a co-owner's or the bot's own issue gets `status/needs-input`), or the owner says so |
| `status/paused` | Parked on purpose: nothing wrong, just not now (its milestone isn't being worked, the owner deferred it). A comment says why and what resumes it | manager |

**In progress means a box, always** (owner, 2026-11-16). `scripts/factory launch`
sets it, only after the box exists, with a comment naming the box. Never set
it by hand: not when a decision unblocks an issue, not when you reopen one,
not while you mean to start a worker soon. Until the box is up, it's
`status/ready`. When the box is retired or archived without the issue done,
the label goes back to what the issue now is (`ready`, `blocked`, `paused`,
`in-review` if its PR is green), in the same step. A worker that takes over a box (`submit`,
adoption, a platform worker's job) gets the same comment naming where the
work is happening. The heartbeat's `stale-in-progress` rule lists any
in-progress issue with no live box of ours (`watch`).

**A blocked or paused label never stands alone** (owner, 2026-11-09): when you
set either one, post a comment in the same step that says what it waits on,
with a link (`Blocked on discobox-ai/discobox#865` / `Paused: v0.20 work; the
owner is working v0.19.x only (2026-11-07). Resumes when v0.20 starts.`). When
the reason changes, comment again; when it clears, swap the label and say so.
An issue or PR that waits on another one also links it in its body where the
template has room (`Depends on #N`).

## Status in the Factory project

Status is moving from these labels to the Status field of one org-wide
GitHub Project, discobox-ai's **Factory** (#5) (owner, 2026-12-16: "Org
wide, one-to-one, those labels are fine, turn off all automations and let
the factory do it, a new one"). It is one to one: no label is New,
`status/triaged` is Triaged, `status/ready` Ready, `status/in-progress` In
progress, `status/in-review` In review, `status/needs-input` Needs input,
`status/needs-decision` Needs decision, `status/waiting-external` Waiting
external, `status/blocked` Blocked, `status/paused` Paused; closed or merged
is Done. The project has no workflows: the factory alone sets it. `type/*`,
`priority/*` and `area/*` stay labels.

It goes in three steps, each a switch in `manager.yaml` `github.project`:

1. **Off** (`statusWrite: false`, `statusSource: labels`): the labels, as
   above. Nothing reads or writes the project.
2. **Dual write** (`statusWrite: true`): the labels are still the truth.
   Every status label the factory sets also sets the item's Status, adding
   it to the project first; closing an issue sets Done. The heartbeat's
   `project-sync` rule adds any open issue or PR missing from the project and
   sets back a Status that differs from its labels (a label put on by hand).
   `scripts/factory project-sync --apply` does every item at once, and sets
   closed and merged ones Done: the migration.
3. **Cutover** (`statusSource: project`): status is read from the project.
   The factory writes it there only, never a status label; an item not in
   the project yet is read from its labels until `project-sync` adds it. A
   sponsor is whoever last moved the issue to Ready (its timeline's
   project Status changes), not who put `status/ready` on.

When an item had two status labels (a PR paused on its own beside its
issue's copy), the project shows the most telling one: Paused, Blocked,
Needs decision, Needs input, Waiting external, In review, In progress,
Ready, Triaged.

## Assigned only when asked

**The manager assigns no one unless an owner, a co-owner or a member of
the `triage` team asks** (the team added 2026-12-12: "allow members of the
triage group to talk to you to do triage work"; owner,
2026-12-11: "You should not assign anyone to an issue unless you are asked
to. For example, an owner or co-owner could ask you to assign a specific
issue to someone."). Assignment means ownership: the assignee sponsors the
work by putting `status/ready` on it (Sponsors, below). A team member's
"I'll sponsor N" is a request to assign them and add `status/ready`. When
one of them asks, `scripts/factory assign <owner/repo#N> <login>` does it; no
heartbeat rule assigns or unassigns anyone.

What waits on the owner is its label, not an assignment: `status/in-review`
(review and merge), `status/needs-input` (answer the worker in its box) and
`status/needs-decision` (the decision the issue states), with a line in
#factory. (Until 2026-12-11 the `owner-attention` rule
assigned the owner to everything carrying one of those; its old
assignments were left in place.)

**The owner answers by commenting** (owner, 2026-12-01: "how else would I
answer something that needs decision or input? I'm just going to add a
comment ... the comment needs to be read and understood"). A comment by the
owner on an issue labelled `status/needs-decision` or `status/needs-input`,
in GitHub or from their own UI, in any words, is their answer. Read it and
act on it as if they'd said it in chat: a decision moves the issue to the
status it implies, with one comment saying what happens next; an answer to
a worker's question is typed into the worker's box, which is woken; a
question back gets answered. Never ask them to restate it in another form.
The heartbeat's `owner-answer` rule flags any such comment until you act:
until the issue's status label or a comment by the bot is newer than it. So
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
the newest `status/ready` on it was put there by one of its current
assignees, never the bot (`factory/src/sponsor.ts`). The bot doesn't assign
anyone unless an owner or co-owner asks it to, so a person assigns and
readies. Triage stays automatic and ends at `status/triaged`.

The one exception (owner, 2026-12-11: "the only exception should be 'any
change that only changes test code'"): an issue labelled `test-only`, which
only a triage verdict sets, may start with the bot's own `status/ready`.
So may a flaky test's fix, `type/flake` (owner, 2026-12-16: "make flaky tests never need a sponsor and also immediately go through"): triage
sets `status/ready` on a flake that's ready to deliver, and it starts with no
sponsor.

The owner's own word stands in for a sponsor on one named issue (owner,
2026-12-11: "2270 continues"): when the owner or a co-owner says, in their
own words, that an issue's work goes ahead, the loop puts `status/ready` on
it and launches it with `scripts/factory launch next --repo R --issue N
--owner-go --apply`, quoting them on the issue. With `--owner-go` an issue at
`status/triaged` starts too, so the label needn't be set by hand. Nobody else's word does,
and the heartbeat never uses `--owner-go`.

The bot otherwise sets `status/triaged`, not `status/ready`: triage ends
there, and so do issues the bot files. It may put `status/ready` back on an
issue a person already sponsored (its blocker closed, its ADR merged, its
box retired mid-job): the sponsor is the newest person, not the bot, to put
it on, so that keeps their sponsorship. On anything else the bot's own
`status/ready` sponsors nothing, and the issue waits.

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
never triaged (no `status/*` label, filed before 2026-11-04) are triaged only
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
above. Until then the manager starts no triage in it (`gates.md`); a
`migrate-labels` worker plans the migration, the owner approves the plan in
its box, and it applies it.

The mapping from today's labels is in the `migrate-labels` worker skill, which
applies it (a worker can't read this repository, so the skill carries it).
