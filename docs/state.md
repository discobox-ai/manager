# State

The manager keeps no state that only it can read. A new session, or a new
manager, rebuilds the whole table from three places:

1. **GitHub.** Each open issue's `status/*` label, its linked PR, and that PR's
   checks and mergeable state.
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

- `table.json` (the table) is a cache: `start-loop` rebuilds it.
- `queue.jsonl` (`scripts/queue`) is the one thing here that is **not** a
  cache: the loop's to-do list of instructions and holds that GitHub doesn't
  record. Keep it; don't rebuild it from memory.
- `stopped-for-archil.json` lists the boxes a pause stopped, to start again
  when the owner says (`recover`). Not a cache either.

The side-pane mod is kept in the repository (`.agents/skills/start/mods/`);
a session's own copy of it is a copy.

Nothing that matters lives in a session: the owner can delete them all and
start again with `/start`. Anything else on the box (a local list of watched
PRs, a "last seen" file) is a cache: losing it costs only a rebuild.
