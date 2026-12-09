# Gates: what the manager does alone, and what goes to the owner

The manager acts alone on everything mechanical and reversible. Anything that
sets direction, trust or what ships goes to the owner: tell `manager-chat`,
which tells them in one line.

| Event | The manager does alone | Goes to the owner |
|---|---|---|
| The owner asks for a box to work in | Starts an ad-hoc box (`workers`, Ad-hoc boxes), within capacity | – |
| The owner wants to prototype something | Starts a prototype box (`workers`, Prototype boxes), within capacity | – |
| A prototype is dropped | Retires the box, files nothing | – |
| A PR into a feature track's branch is ready (`tracks`, `merge: manager`) | Fast-forwards the track's branch to it, closes its issue, ticks the epic, retires the box (`workers`, Feature tracks) | The track's branch into main |
| A stable release is tagged | Files the site import and publish issues and starts their workers (`workers`, Release docs) | Merging the import PR into `main`, and approving the credential that moves `prod` to publish discobox.ai |
| The owner says "take over PR N" (anyone's PR) | A community PR first gets a `community-review` box's safety read and takeover brief, and goes on only with a read of its head that says safe (owner, 2026-12-09). Then back-fills its issue, comments on the PR, launches a `deliver-issue` worker that cherry-picks a teammate's commits as they are, or a community PR's as one squashed commit, and carries it through review and verify like any factory PR; closes the old PR once the bot's PR is open (`workers`, Taking over a PR) | The milestone, if the owner didn't say; a community PR whose read isn't safe or whose review says close it; merging the new PR |
| The owner says "submit box X" | Types `/submit` into it once it's idle | Its questions, answered in the box |
| A submit comment lands on an issue (`submit` §5) | Applies its proposed labels and a status: *carry-on* → `status/in-progress`, the box becomes its worker; *waiting-on-adr* → `status/blocked`, the box is kept (powered off) and woken to carry on as `deliver-issue` when the owner merges its ADR PR; *parked* → `status/ready`, or `status/blocked` on a Proposed ADR, and the box is retired; *design-only* → `status/ready`, the box is retired. The owner's own work skips triage and the priority gate | Its ADR PR: read it there, merge it (accepting it) or reject it |
| A community PR (author not an owner, member or collaborator) | Labels it `community` and starts a `community-review` box (owner, 2026-11-25): a safety read of each head's diff as untrusted data, then, if safe, a technical review posted for its author, ending in a recommendation. Its own CI plays no part: nobody approves its workflow runs (owner, 2026-12-09). Within a day the author gets one reply by @-mention. No issue named: files one from its description (never from its code) and links it. Never merges or pushes it | The decision: merge it, have us take it over with credit (`workers`, Taking over a PR), or close it |
| Our PR and a community PR are both open for one issue | The `community-review` box compares the two on the code and recommends which to keep; the other is closed with a line naming the kept one (`github` skill, Closing) | Which one merges |
| A maintainer's PR with no issue | – | "Needs an issue", in one line. Don't file one for someone else's PR |
| A watched repository isn't migrated (lacks the `status/*` and `type/*` labels, `labels.md`) | Starts no triage in it. Starts a `migrate-labels` worker for it | The plan, approved in the worker's box |
| New issue, no `status/*` label, in a migrated repository | Starts a triage worker (`triage-issue`), at most `workers.triageMax` at once: a reported flake (a test that fails intermittently) first, then issues in the release milestone, then highest `priority/*`, then newest (`scripts/factory launch next` picks them in this order; the heartbeat's `ready-launch` rule queues each, 2026-12-09). An issue the manager files for a flake it saw in CI, or a worker files titled `Flaky: `, skips triage: `type/flake`, `priority/high`, `status/ready` | – |
| An issue is `status/in-progress` but no box of yours holds it | Starts no worker for it: someone else's worker has it | Only if it stays that way with nothing moving |
| Triage verdict | Applies the labels the verdict proposes (the heartbeat's `triage-verdict` rule, once the verdict is newer than the issue's status label), and sends it to `status/ready` **whatever its priority** when the fix is clear (owner, 2026-11-20; #1400). A `type/flake` is always at least `priority/high`. A non-obvious design still gets an ADR first, when a worker picks it up. Labels it `adr-fast-track` when it needs an ADR and its author (`user.login`) is `ibuildthecloud` or `ibuildthecloud-bot` (owner, 2026-11-30). **High or critical: a heads-up, not a gate** (below) | Only a real decision becomes `status/needs-decision`: whether to do it at all, which of competing approaches, product direction, or a security advisory. The issue says what to decide |
| The owner says to cut a release | If discobox's pool VM guest is stale, first a `cut-release` box for the next `vm/v*`/`vm-kernel/v*` tags, then a worker's PR bumping the pins (`workers`, Cutting a release, step 0). Then a `cut-release` box for the tag on the default branch's green head; retires each when it's `ready`. When the prerelease is published, starts the two `validate-release` boxes | Approves each tag box's credential request (never the manager) |
| An issue found by release validation (`validate-release`) | Files it `priority/high`, `status/ready` (owner, 2026-11-04: release-validation findings always come first); no owner gate | – |
| `status/ready` and a free slot | Takes the next up (`docs/labels.md`, Next up): blockers first (`type/flake`, release-validation findings, anything that breaks CI or blocks a milestone issue), then issues in the release milestone, then the rest, each by `priority/*`. The heartbeat's `ready-launch` rule queues it for the background launch runner (owner, 2026-12-09); by hand, `scripts/factory launch next --apply`, which picks the issue, chooses the skill, says why, and sets `status/in-progress`: with no design question, or one an accepted ADR covers, `deliver-issue`; otherwise `deliver-issue` with `-p 'Fast track ...'` if the issue is labelled `adr-fast-track`, else `propose-adr` | – |
| A fast-track PR (it closes an `adr-fast-track` issue) is green | Its Process check runs as for any implementation PR; its ADR is in it, already `Accepted` (owner, 2026-12-07). It's "Review and merge": design and code together | Read the ADR and the code: approve (approves both), or comment what to change (the worker revises ADR and code together) |
| An ADR PR is green (a conflict doesn't matter) | Gets its PR review; sets `status/in-review` once that scores 90 or more, or is at an impasse (the heartbeat's `pr-in-review` rule; no Process check). It isn't rebased until the owner approves it, then rebased at once (owner, 2026-11-20) | Review and merge (merging is accepting), or reject with a comment |
| An ADR PR merges | Retires its `propose-adr` worker. Sets the issue `status/ready` and, with a free slot, starts a `deliver-issue` worker, which marks the ADR Accepted and implements it in one PR | – |
| An implementation PR is green, with no conflict | In discobox and vm, nothing: its repository's `pr-check` box reads its Evidence and posts the process comment (or a "missing" one). On its Process check, it gets its PR review, and `status/in-review` is set once the review scores 90 or more, or is at an impasse (the heartbeat's `pr-in-review` rule); on "missing", wakes the worker with what's missing. Elsewhere, does the check itself (`github` skill, The process comment) | Review and merge, after the comment |
| The merge gate refuses an in-review PR | Nothing more: the PR's `pr-review` box (below) has scored it or is scoring it | Review and merge, with the score to go on |
| A PR is ready for review | The heartbeat's `pr-review` rule asks for a `pr-review` box (owner, 2026-12-08, 2026-12-09): a PR out of draft, green, with no conflict and its Process check (an ADR PR: green), whose head has no Merge score yet, or whose worker answered the last one with a Response to merge score. The box reviews it, posts its Merge score, leaves tuicr drafts and powers off. The rule retires review boxes when their PR closes or a newer review is done | – |
| A PR conflicts with its base | If it's at "Review and merge" (or green and on its way there): launches a new `rebase-pr` worker for it at once, whatever its rank: the owner merges in any order (owner, 2026-11-05). A new worker, not a wake of the PR's old box (owner, 2026-12-05); a rebase worker may run beside the issue's old box (`workers`, Rebases) | – |
| A PR's CI fails and its worker is stopped | Starts the worker again on `fix-ci` | "Look at it" if the worker says it can't make it green |
| Main's CI fails | If it looks like a flake (unrelated to the commit), files a `type/flake` issue (`priority/high`, `status/ready`); the manager can't re-run CI (the bot has Triage). Otherwise files an issue and starts a `fix-ci` worker | – |
| A PR merges | Closes its issue if it's still open, and retires its worker as it sleeps: archived with `discobox rm`, never woken first | – |
| A worker asks for a credential | Approves it when it fits the box's job: what its launch would have bound, such as an adopted box asking for its job's role (`adopt`); and a discobox-ai/vm worker's Archil key, with `archil-2` (the heartbeat does it, owner 2026-12-09) | Anything wider: another repository, merge, labels, a draft token, any other secret |
| The owner asks to adopt a box | Adopts it, writes its issue, tags it, gives it its role, briefs it (`adopt`) | Approving the adoption in the console |
| A worker stops on a question | Makes sure the box is tagged `needs-input` and its issue is `status/needs-input`, setting them if the box didn't (`workers`, A question without its tag) | "Answer in the box"; the owner answers in the box |
| A worker shows a mechanical prompt (login expired, the first-run permission dialog) | Answers it (see `workers`) | – |
| Disk below `disk.minFreeGiB`, or load above `disk.maxLoad` | Starts new workers on `workers.overflowPool` (archil) instead of here; has idle workers free their build caches | Only if it can't recover |
| A worker waiting on the owner, its screen still for `workers.pauseAfter` | Stops it (`workers`, Power) | "Answer in the box"; opening it starts it |
| An event for a sleeping worker's PR or ADR (review, comment, failing check, a rebase it's due) | Starts it and types one line saying why. Not for a merge | – |
| A finished worker | Archives it (`discobox rm`) | – |
| A PR's Merge score is below 90 | The heartbeat's `score-low` rule wakes the PR's worker, whatever its `ready` tag says, once per head, to address the review and post its Response to merge score; a push or the Response brings a new review, round after round, until 90 or an impasse (owner, 2026-12-09: "set the merge threshold to 90 and anything below that needs to be addressed by the box, re-reviewed, until we eventually get to >=90"). `needs-input` or `blocked` is left alone; no worker is a flag | – |
| A PR's Process check says missing at its head | The heartbeat's `process-missing` rule wakes the PR's worker, whatever its `ready` tag says, once per head, to fix what the check lists and update the Evidence (owner, 2026-12-08: 14 green PRs sat on a missing check, their workers asleep and tagged ready). A worker tagged `needs-input` or `blocked` is left alone; no worker: a `check` to launch one | – |
| A ready PR has had no Process check for its head for 2 hours | The heartbeat's `process-unchecked` rule flags it: have that repository's pr-check box rescan, or launch one if the repository has none (owner, 2026-12-08) | – |
| An issue has sat `status/blocked` for 3 days | The heartbeat's `blocked-stale` rule flags it: read what it waits on; if that has closed or merged, set it `status/ready` (or wake its box); else note the blocker on it (owner, 2026-12-08) | – |
| A worker stops or sits idle mid-job with no state tag | The heartbeat's `liveness` rule wakes it itself, with the carry-on line: an in-progress issue's worker, stopped or idle at its prompt for an hour, no ready, blocked, needs-input or held tag, no open PR. Once an hour, within `workers.max`, a local box only while this host has room; after 3 wakes in 6 hours it's a `check`: read its screen (owner, 2026-12-02) | – |

When several things wait on the owner, give them in order of how much each
unblocks downstream (critical path first), then by how hard the decision is to
reverse (trust roots and stored credentials rank high).

## Heads-up on a high or critical triage (owner, 2026-11-20)

High and critical issues go straight to `ready` and start first. The owner
still sees the rating, so a triage box can't quietly push its issue to the
front:

- **High:** for 24 hours, or until the owner says anything about it,
  `manager-chat` names it when the owner asks where things stand:
  `triaged <priority>, started`, "Check the rating (optional)". It never
  blocks the worker.
- **Critical only:** `manager-chat` also says it in chat, in one line, with
  the title, why it's critical, and that work has started.
- **The owner disagrees:** set the priority they say, and the issue drops to
  its new place in the queue. If its worker hasn't pushed yet and it's now
  medium or below, leave the worker on it.
