# State

The manager keeps no state that only it can read. A new session, or a new
manager, rebuilds where everything stands from three places:

1. **GitHub.** Each open issue's and PR's Status in the Factory project
   (`docs/labels.md`, Status in the Factory project; its `status/*` labels
   for one not in the project yet), its linked PR, and that PR's checks and
   mergeable state.
2. **Box tags.** Each worker the manager created carries
   `repo=<owner>/<name>`, `issue=<N>`, `job=<…>`, `pr=<P>`, and a state tag:
   `needs-input`, `blocked` or `ready` (defined in the `worker` worker skill).
   A retired worker is archived (`discobox rm`). List them with
   `discobox ls -o json`, filtered on `createdBySandboxId` equal to the
   manager's own box ID.
3. **The event queue.** `discobox-monitor` events wait until popped, so
   nothing that happened while the manager's session was down is lost
   (`.agents/skills/watch`).

On the box, in `~/.local/state/discobox-manager/`:

- `queue.jsonl` (`scripts/factory queue`) is the one thing here that is **not** a
  cache: the loop's to-do list of instructions and holds that GitHub doesn't
  record. Keep it; don't rebuild it from memory.
- `paused-boxes.json` lists the boxes a pause stopped, to start again
  when the owner says (`start` §3d). Not a cache either.

- `factory-wakes.json` (`scripts/factory heartbeat`) records the one-shot
  wakes the heartbeat has sent (a red head, a conflict, a design approval),
  so a worker isn't woken for the same event every heartbeat. A cache:
  losing it costs at most one repeated wake.

The dashboard (`dashboard/README.md`) keeps its own, in
`~/.local/state/manager-dashboard/`:

- `snoozed.json` and `reviewed.json` are the owner's own marks (a PR or
  issue set aside until it changes; hunks and files read). **Not caches**:
  GitHub doesn't record them. Keep them.
- Everything else there (collected PRs, analyses, `issues.json`, the
  repository checkouts in `repos/`, `bin/sigdiff`) is a cache: the dashboard
  collects again what is missing, and an analysis lost is a model run to
  redo the next time its page is opened.

**Converge, don't remember.** Anything that has to follow a change (a
label after a check, a milestone after the issue's, skills after a push)
is a heartbeat rule that compares what is with what should be, and acts
on the difference (`factory/README.md`). Never a step to remember after
an event: a missed event then drifts unseen (2026-11-30: the long-lived
boxes were 20 skills behind). `/start` is safe to run at any time for the
same reason.

Nothing that matters lives in a session: the owner can delete them all and
start again with `/start`. Anything else on the box (a local list of watched
PRs, a "last seen" file) is a cache: losing it costs only a rebuild.
