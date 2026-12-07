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
| `status/ready` | Go: the next free worker takes it | owner, or the manager per `gates.md` |
| `status/in-progress` | A box of ours is working on it: launched, tagged `issue=N`, and named on the issue ("**In progress:** … discobox:///<id>") | manager, only through `scripts/factory launch` |
| `status/in-review` | Its PR is green, waiting for the owner. On a PR: ready for the owner's review now, the one label the owner looks for: out of draft, every check green, no merge conflict, and a Process check for its head, or, for an ADR PR, no Process check needed and a conflict allowed (owner, 2026-11-18, 2026-11-20). Kept by `scripts/factory heartbeat --apply` (`pr-in-review`) | manager |
| `status/blocked` | Waiting on something specific that isn't done: another issue or PR (linked), an owner action, an outside fix. A comment says what | manager or worker |
| `status/waiting-external` | Waiting on someone outside the project: a reporter's details, a vendor, an upstream fix. A comment **addresses them by @-mention** with the questions ("@login, could you …"), never only about them in the third person (owner, 2026-11-24). A reply from them takes it off and back to triage; 30 days with none closes the issue as not planned (owner, 2026-11-24). Kept by `scripts/factory heartbeat --apply` (`waiting-external`) | manager, when triage's `Next` is "needs … from the reporter" or the owner says so |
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

## Assigned to the owner

**Assigned means the owner has something to do** (owner, 2026-11-30:
"things assigned to me are things I need to look at ... anything that
needs input or review should be assigned to me. So both issues and PRs").
`state:open assignee:ibuildthecloud` is their to-do list. The heartbeat's
`owner-attention` rule keeps it: an open issue or PR is assigned to the
owner exactly while it carries one of

- `status/in-review`: review and merge (design review for a fast-track PR
  without `design-approved`);
- `status/needs-input`: answer the worker in its box;
- `status/needs-decision`: the decision the issue states;
- `needs-ci-approval`: approve a community PR's workflow run,

and the owner comes off when none applies. Nobody else is assigned or
unassigned. Anything needing the owner gets one of those labels, so it
shows up there; never assign the owner by hand for anything else.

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
| `needs-ci-approval` | A community PR whose workflow run waits on the owner's "Approve and run" (only while GitHub holds its runs; a contributor whose runs start by themselves never gets it, owner 2026-12-05). Set when its safety read is posted (a "safe" verdict, or a concern for the owner to read first), removed once its checks have started (owner, 2026-11-25: "I'd prefer a label I can search for on the PRs"). The heartbeat's `ci-approval` rule takes it off when CI starts, and flags a labelled PR whose head no read covers (owner, 2026-12-04) | manager |
| `adr-fast-track` | On an **issue**: its ADR is written and implemented in one PR (owner, 2026-11-30; who qualifies: `docs/gates.md`, Triage verdict). Set at triage when the issue needs an ADR; the owner can take it off to send it back to an ADR PR alone. The PR that closes it is fast-track through it: neither the merge gate nor the merge bot merges that PR without `design-approved` | manager |
| `design-approved` | On a **PR** closing an `adr-fast-track` issue: the owner approved its design (the ADR). The owner adds it, or approves the PR, which approves the design too: the heartbeat's `design-approved` rule then adds it (owner, 2026-12-07). The worker then marks the ADR Accepted; the code still needs the owner's approval | owner only |
| `no-automerge` | The merge gate (`worker-skills/merge-gate`) leaves the PR alone; the owner reviews and merges it. Set by the manager when a PR the gate could take shouldn't merge without the owner (e.g. a low merge score), removed only when the owner says | manager |
| `needs-rebase` | On a PR the owner approved: it conflicts with its base. The manager wakes its worker to rebase (`workers`, The merge bot) | the merge bot (`merge-queue`) |
| `auto-merged` | On a PR: the merge-gate box merged it, for the owner's audit (`manager.yaml` `autoMerge.label`) | the merge-gate box |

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
