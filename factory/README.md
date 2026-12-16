# factory

The manager's mechanical rules as code: what `docs/gates.md` says the
manager does alone, computed from one read of the boxes and GitHub, and
printed before anything is done. Run it as `scripts/factory`.

TypeScript run directly by node 25 (type stripping), with no build step.
`factory/bin/factory` installs the pinned dependencies (`pnpm install
--frozen-lockfile`) the first time `node_modules` is missing.

## Commands

| Command | Does |
|---|---|
| `factory heartbeat` | Every rule below over one read; prints one line per action. A dry run. |
| `factory heartbeat --apply` | The same, then acts. The `watch` skill's heartbeat. |
| `factory heartbeat --only <rule>[,<rule>]` | Only the rules named. |
| `factory alive` | Whether the loop is alive: a full `heartbeat --apply` in the last 30 minutes, and no flag printed for 2 hours unhandled (a full applied heartbeat records both in `factory-alive.json`). One line per problem, exit 1. `manager-chat` runs it every 15 minutes (`start` §5). |
| `factory status` | The host, the two sessions, the long-lived boxes, workers stopped mid-job, parked and untagged boxes, credentials (`start` §3a). Read-only. |
| `factory start-boxes [--apply]` | Starts the long-lived boxes that are down, one at a time, copies the skills on main in, and types each the re-arm line; skips `held` boxes, and Norm 01:00–16:00 UTC (`start` §3c). |
| `factory launch <skill> --repo R [--issue N] [-p P] ... [--apply]` | Starts one worker box (`workers`, Launch): the old `scripts/launch`, with the same flags. A dry run unless `--apply`. |
| `factory launch next [--apply]` | Picks the next issue to start and its skill, says why, and launches it. |
| `factory triage apply <repo> <n> [--apply]` | One issue's last triage verdict, applied by hand whatever label came since, and its triage box retired (the `triage-verdict` rule does it on its own). |
| `factory norm send [--apply]` | Norm's snapshot (`workers`, long-lived.md): none 01:00–16:00 UTC; the :35–:49 slot always sends and moves `norm-last`; other slots send only on change. Types only the snapshot line. |
| `factory norm snapshot [--since ISO]` | Prints the snapshot Markdown Norm's skill reads. Read-only. |
| `factory project-sync [--apply]` | Puts every open issue and PR of the watched repositories in the Factory project with the Status its labels say (New for none), sets back one that differs while labels are the truth, and sets closed and merged items Done: the migration to project Status (`docs/labels.md`, Status in the Factory project). A dry run works with the project off; `--apply` needs `github.project.statusWrite`. |
| `factory item-status <owner/repo#N> [<Status>] [--apply]` | One issue's or PR's Status in the Factory project; given a Status (an option, `In review`, or the label it was, `status/in-review`), sets it there, adding the item first. A dry run unless `--apply`; never writes a label. How the loop moves an item by hand once status comes from the project. |
| `factory labels [--apply] (--all \| <repo>...)` | Creates or updates the label set (`src/labels.ts`; `docs/labels.md`) as the owner (`GH_TOKEN=$(gh auth token)`): the bot can't. Never deletes. |
| `factory queue add\|list\|done\|drop ...` | The loop's to-do list (`start-loop`), in `queue.jsonl` as before. |
| `factory wake <box> <text> [--apply]` | Starts a box if it sleeps, waits for its prompt, types one line. Refuses the owner's boxes, Norm, and a box with a dialog open (the bottom 15 lines of its live screen). |
| `factory refresh-skills [--apply] [<box>...]` | Copies `worker-skills/` into running long-lived boxes (or those named); a dry run says how many skills each is behind. Never a stopped box. The `skills` rule does this for long-lived boxes; this is for a short-job worker. |

Nothing to do prints nothing and exits 0. A repository that can't be read,
or an action that fails, is reported at the end, the rest carry on, and the
exit is 1. GitHub comes from `GH_TOKEN`, or `discobox-access env` when
it's unset.

## Rules

| Rule | Does | `docs/gates.md` row |
|---|---|---|
| `triage-verdict` | Applies a `**Triage:**` verdict newer (posted or edited) than the issue's last status label: one type, one priority (a `type/flake` at least high), areas and platform the repository has, `adr-fast-track` for a design question from the owner or the bot, and the status its Next calls for (ready, needs-decision with a `tellOwner`, waiting-external, blocked). A critical is a `tellOwner`. Then retires the triage box once it rests. A duplicate or a fix found is a `check`. Verdict bodies come from a second query, only for issues a triage box holds or with no status and a new comment by the owner or the bot. | Triage verdict |
| `finished` | Archives a worker whose PR merged or closed, or whose issue closed with no open PR. Closes an issue its PR merged without closing, naming the PR. An issue still open with another PR of ours on it, or after a `Part of` PR, is a `check`, not a retire. | A PR merges; A finished worker |
| `stuck-drafts` | Wakes the box of a draft whose checks all finished (asleep, or idle at its prompt) with the CI-done nudge. A `blocked`/`needs-input` draft still for 2 hours is a `check`. | An event for a sleeping worker's PR or ADR |
| `conflict` | A green, out-of-draft PR of ours that conflicts with its base: a `check` to launch a new `rebase-pr` worker, never a wake of its old box (owner, 2026-12-05); a live rebase worker on the PR is woken instead, or left alone while it works. Never an ADR PR the owner hasn't approved. Once per head and base. | A PR conflicts with its base; An ADR PR is green |
| `ci-failed` | Wakes the worker of an out-of-draft PR of ours whose checks failed, on fix-ci. Once per head. | A PR's CI fails and its worker is stopped |
| `longlived` | Starts each long-lived box that is down, copies the skills on main in, and types it the re-arm line. Not Norm, not `held`. | (`workers`, long-lived.md; `start` §3c) |
| `skills` | For each running long-lived box whose `SKILL.md` files differ from `worker-skills/`: copies them in and types it to re-read them (Norm: copied, nothing typed). Only when `worker-skills/` is exactly `origin/main`'s, else a `check`. Reads the boxes only when this rule runs. | (`workers`, long-lived.md, Keeping skills current) |
| `pr-in-review` | Keeps open PRs at Status `In review`: green, out of draft, no conflict, a Process check for the head, and a Merge score of 90 or more at the head or an impasse (declared, or three reviews). An ADR PR needs no Process check and may conflict; a PR closing an `adr-fast-track` issue is a code PR. Pending checks leave it alone. | An implementation PR is green, with no conflict; An ADR PR is green; A fast-track PR ... is green |
| `pr-milestone` | Sets each of our open PRs' milestone to its issue's: the one it closes in its own repository, else its `Part of #N`. Never clears one; issues in different milestones are a `check`. | (`github` skill, A PR carries its issue's milestone) |
| `ci-approval` | Retired (owner, 2026-12-09: no CI approval for community PRs): takes the old `needs-ci-approval` label off any open PR. Kept by name for the `pr-labels` monitor's `--only` list. | (`github`, Community PRs, No CI approval) |
| `needs-input` | Sets `Needs input` on the issue of a box tagged `needs-input`. The other way round (the Status with no tag), a `check`: a tag write starts a sleeping box. | A worker stops on a question |
| `owner-attention` | Assigns the owner to every open issue and PR labelled `status/in-review`, `status/needs-input` or `status/needs-decision`, and unassigns them from the rest; nobody else. Runs last, on the labels this run sets. | (`docs/labels.md`, Assigned to the owner) |
| `owner-answer` | Flags every open issue at `Needs decision` or `Needs input` with a comment by the owner newer than its last Status change and than the bot's last comment: their answer, in any words, for the loop to read and act on. Repeats until a new Status or a bot comment shows it was. | (`docs/labels.md`, The owner answers by commenting) |
| `waiting-external` | A reply from the outside party moves it back to triage; 30 days with none closes the issue as not planned; nobody @-mentioned is a `check`. | (`docs/labels.md`, Status: Waiting external) |
| `stale-in-progress` | `check` lines only: in progress with no box, ready or untriaged with no box (start them with `factory launch next`), unanswered comments (a worker asleep mid-job is `liveness`'s). | An issue is `In progress` but no box of yours holds it; New issue...; `Ready` and a free slot |
| `project-sync` | Only while `github.project` writes the project: adds an open issue or PR missing from the Factory project with the Status its labels say (New for none), and, while labels are the truth (dual write, not at cutover), sets back a Status that differs from them; 25 a run (`factory project-sync` does them all). Runs last: a status another rule sets this run wins. | (`docs/labels.md`, Status in the Factory project) |
| `liveness` | Wakes an in-progress issue's worker that is stopped, suspended, or idle at its prompt for an hour (discobox's reported time), with no `ready`, `blocked`, `needs-input` or `held` tag and no open PR, with the carry-on line. Once an hour per box; after 3 wakes in 6 hours, a `check`. A stopped box starts only within `workers.max`, and on this host only within `workers.localMax` and while disk and load allow; the rest are counted in one `check`. A box in error is a `check`. Reads the boxes, so it runs when events go quiet (owner, 2026-12-02). | A worker stops or sits idle mid-job with no state tag |

Left to the loop's judgement (printed as `check`, never acted on): anything
that needs a screen read, a comment's wording, a launch (`factory launch next`
makes it), or a choice between two readings of the state.

**Already woken.** `conflict` and `ci-failed` wake once per event. Each
records its wake in `~/.local/state/discobox-manager/factory-wakes.json` (a
cache, kept 30 days), keyed by the PR and its head or base.

## Status

Rules read an item's status through `src/status.ts` (`statusesOf`,
`hasStatus`, `statusEventsOf`), never its labels: the `status/*` labels, or
the Factory project's Status field, as `manager.yaml` `github.project`
says (`docs/labels.md`, Status in the Factory project). They still say a
status change as a `label` action with `status/*` labels; `routeStatus`
(run by the heartbeat's plan and by `carryOut`) keeps it as it is with the
project off, adds a `setStatus` after it in dual write, and turns its
status labels into a `setStatus` at cutover. A closed issue gets Done.
`setStatus` adds the item to the project when it isn't in it
(`addProjectV2ItemById`) and sets its Status (`updateProjectV2ItemFieldValue`),
with the project's field and option ids looked up once a run, by name. The
reads ask for the project's items, and at cutover its Status changes, only
while the project is on: off, every query is as it was. With
`github.project.cutoverAt`, an item's status changes before that time are
its label events and after it its project Status changes, so the bot's
copies during the migration restart no "since". The sponsor reads both
(`src/sponsor.ts`): a sponsorship given with the label before the cutover
still counts. `statusWord` names a status in a rule's line as the source
does (`status/ready`, or `Ready`).

## Launch

`factory launch` (`src/launch.ts`, `src/commands/launch.ts`) reads
everything once (manager.yaml, `discobox ls`, the issue, the host's load
and disk, this checkout, the delegated GitHub secret), computes the pool,
harness, role, `discobox run` line and tags, and prints them with every
refusal. `--apply` runs the box only when nothing refused, then tags it and,
for a deliver or ADR issue, sets its Status to `In progress` (with the
project the source, no label is written) with a comment naming the box. `--dry-run` is the default
and wins over `--apply`.

Each refusal is a `LaunchRefusal` naming its gates.md row or manager.yaml
key: `workers.stopped`; `workers.paused` outside `pausedExcept` (unless
`--ignore-pause`, the owner's explicit ask); a dirty checkout or one not at
`origin/main`; `workers.max` (running or starting boxes this manager
created with a worker job, `adhoc` and `prototype` included);
`workers.triageMax`; an issue a live box already holds (only `job=validate`
boxes share one); a busy host for a box that must stay local, or inside
`workers.localGapSeconds`; no single delegated GitHub secret. A flag that
can't be built (unknown skill, no role, a prompt over 256 bytes) is a
`LaunchUsageError`, exit 2.

The pool, as the script chose it: local while fewer than
`workers.localMax` worker boxes run there, the 1-minute load is at most
`disk.maxLoad` and free disk at least `disk.minFreeGiB`; otherwise, or with
`workers.overflowFirst`, or inside the local gap, `workers.overflowPool`.
Only worker skills overflow; long-lived boxes, other skills, an issue
verified **live** and `--local` stay local and wait. `--pool` picks one;
`--ignore-load` stays local.

`launch next` (`src/next.ts`) ranks every open issue of every watched
repository: new issues to triage (in a migrated repository; a reported
flake first, then the release milestone, then priority, then newest), then
`status/ready` by `docs/labels.md` Next up (focus, blockers: `type/flake`
and release-validation findings, the release milestone and `alsoIn`, the
next release, the rest; each by priority, then oldest), then the untriaged
backlog (filed before 2026-11-04). It skips `tracking` issues, issues a live box
holds, issues outside `pausedExcept`, and triage at `triageMax`. The skill: `triage-issue`
untriaged; `deliver-issue` with the fast-track prompt for `adr-fast-track`;
`propose-adr` when the triage verdict's `**Next:**` (`src/triage.ts`) or `type/adr` leaves a design question that
no merged ADR PR (`Part of #N`, touching `docs/adr/`) covers, skipping one
whose ADR PR is still open; otherwise `deliver-issue`.

## The Action model

Every command computes a list of typed actions first (`src/plan.ts`):
`label`, `setStatus`, `comment`, `closeIssue`, `setMilestone`, `assign`, `retireBox`, `wakeBox`,
`startBox`, `refreshSkills`, `sendSnapshot` (Norm's one line, built by the
executor), `launch`, `flag` (printed as `check`: for the loop) and `tellOwner` (for
`manager-chat` to relay). Each prints one line: what, why, and the gates.md
row. `--apply` executes them in order.

The owner's gates are types and a guard:

- There is no merge, push or credential action. A PR label can only target
  an `OpenPr`, so a merged PR is never labelled.
- `enforceGates` refuses, whatever a rule computed: any start while
  `workers.stopped`; a worker wake or launch outside `pausedExcept` while
  `workers.paused`; a launch past `workers.max` or `workers.triageMax`;
  waking or retiring the owner's own boxes; retiring a long-lived box;
  waking Norm (only `sendSnapshot` reaches it, and goes nowhere else);
  a `refreshSkills` of anything but a long-lived box, or one typing into
  Norm; a milestone or an assignment on a PR not open; assigning anyone
  but the owner. A
  `wakeBox` of a box already running (`factory wake`) isn't held by a
  pause: it starts nothing.
  Refused actions print as `refused`.
- One wake per box per run (the first rule's), and none for a box being
  retired.

## Adding a rule

A rule converges: it compares what is with what should be, every
heartbeat. Anything that must follow a change belongs here, not in a skill
as a step to remember after an event (`docs/state.md`).

1. `src/rules/<name>.ts` exporting a `Rule`: `{name, gates, run(world)}`
   (`late: true` to run after the others, on the labels they set).
   `run` reads the `World` (`src/world.ts`) and returns actions; it never
   calls GitHub or discobox. Cite the gates.md row in a comment and in each
   action's `gate` (add it to `src/gates.ts`; a test checks the row exists).
2. Add it to `RULES` in `src/rules/index.ts`, in the order it should run.
3. `test/rule-<name>.test.ts`: given this world, these actions. Cover the
   incidents the rule exists for. Make sure `test/gates.test.ts`'s busy
   world can't make it emit a forbidden action.
4. Add its row above, and its line to the `watch` skill's heartbeat.

New GitHub fields go in the one per-repository query (`src/github.ts`), and
in `test/fixtures/` in the shape GitHub answers.

## Develop

```sh
pnpm install
pnpm run test     # node --test factory/test/*.test.ts, then the dashboard's tests
pnpm run check    # oxlint, oxfmt --check, tsc (TypeScript 7)
pnpm run fmt      # oxfmt
pnpm run ci       # verify, check, test
```

Lint and format follow discobox-ai/repostd's node standard (ADR 0002):
`oxlint.repostd.json` and `oxfmt.config.ts` are its managed configs.
`.github/workflows/ci.yml` runs `pnpm run ci` on pushes and PRs, advisory
only. The `.discobox/hooks` format TypeScript on edit and run the checks
and tests at review.
