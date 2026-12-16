# Worker skills

Every worker discobox gets these: `scripts/factory launch` passes
`--skills "$PWD/worker-skills"`, a copy of the manager's checkout, which must
equal the pushed `main`. A worker does one job and ends in a defined state.
The manager reads that state; nobody has to read the worker's terminal to
know where it stands.

## The contract every job keeps

It's the `worker` skill, which every job skill reads first: which repository
and issue the box is on (from its tags), the tags that say where it stands,
asking the owner (`AskUserQuestion`, after tagging `needs-input`), its GitHub
access, and keeping the box up. Nothing in these skills names a repository:
how a repository builds, tests, runs and reviews is in its own `AGENTS.md`
and skills (`verify-recipes`; `discobox-review` is in every box).

- **One job per box**, named in its prompt. A box never takes a second issue.
- **Work comes home as a PR** from `discobox/issue-<N>` on the bot's fork
  (the box's `fork` tag, `manager.yaml` `github.forkOwner`), never a push to
  a default branch. A PR opened before the bot moved (2026-12-16) keeps its
  head on the old bot's fork (`worker`, GitHub).
- **The issue is the brief.** Thin means it should have been triaged first:
  say so and stop rather than guessing.
- **A job skill names its role** in its frontmatter, `metadata.discobox.role`.
  The manager binds that role at launch. When a skill starts making a call
  its role doesn't allow, change the role file (or the skill's role) in the
  same commit.

## Jobs

| Job | Skill | Ends when |
|---|---|---|
| Triage | `triage-issue` | A triage comment proposing labels and size, and a verdict; tagged `ready` |
| ADR | `propose-adr` | A Proposed ADR in its own PR, green; tagged `ready` |
| Deliver | `deliver-issue` | Its PR green; tagged `ready` and asleep, woken only when the PR needs it. Retired by the manager on merge |
| Fix CI | `fix-ci` | The fix is a PR, green; tagged `ready` |
| Rebase | `rebase-pr` | The PR rebased keeping both sides, green; tagged `ready` |
| Labels | `migrate-labels` | The repository has the `status/*` and `type/*` labels and every open issue is relabelled, after the owner approved the plan in the box; tagged `ready` |
| Tag | `cut-release` | One annotated tag on the commit in its prompt, with a credential the owner approved for that alone; tagged `ready` and powered off |
| Process check | `pr-check` | Long-lived, one per repository: posts the Process check (or what's missing) on each bot PR once it's green with no conflict; never merges or labels |
| PR review | `pr-review` | One box per PR ready for review: reviews it as a second reader, rates its mergeability out of 100 (the code or the ADR rubric), posts a Merge score comment with its findings and a short review guide, and powers off; woken for each follow-up round, which checks its findings and the diff since; never merges, pushes or labels |
| Norm | `norm` | Long-lived: each hour, draft tweets in Norm's voice from the manager's snapshot of the factory's hour; posts its pick and answers mentions as @ibuildthebot, within its skill's limits |
| Community review | `community-review` | A safety read of each head of a community PR, then, if safe, a technical review posted for its author (or a takeover brief), ending in a recommendation; never merges or pushes, and its CI plays no part |
| Release validation | `validate-release` | One verdict comment on the release's tracking issue, from a fresh install or an upgrade in an empty box |
| Main install | `validate-main-install` | The newest `main` build installs and starts on a clean user, or a discobox issue says it doesn't |
| Merge gate | `merge-gate` | Long-lived: with the owner's credential, rebase-merges a bot PR that passes every gate, and labels it `auto-merged` |
| Merge bot | `merge-queue` | Long-lived: with the owner's credential, merges a PR the owner approved once it's green and conflict-free, labels a conflict `needs-rebase`; never pushes |
| Merge track | `merge-track` | Long-lived: holds the owner-approved credential for one feature track's branch ref, and fast-forwards it to a ready PR when the manager asks; nothing else |
| Prototype | `prototype` | The owner has seen the idea working (or not), with `~/prototype.md` listing what was decided and every shortcut; then submitted or dropped |
| Submit | `submit` | An ad-hoc or prototype box's work is an issue with a submit comment, then carried on as `deliver-issue`, parked on a pushed branch, or kept as design only |

`worker`, `commit`, `open-pr`, `verify` and `technical-writing-guidelines`
are the building blocks those jobs use. Every job writes by
`technical-writing-guidelines` (co-owner, 2026-12-11: "Add it."), as the
`worker` skill says.
