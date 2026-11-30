# Handoff — 2026-11-01

This repository replaced the previous lead: one Claude Code session driving
workers with `orchestrate.sh` and the `orchestrate-issues` skill (removed from this
repository 2026-11-30; in git history). The owner asked for the process to become an agent of its own:

> I want it so that I can talk to you and you orchestrate all work by spinning
> up boxes and follow our process. Plus you watch all github issues and PRs on
> the repos we want to watch and handle incoming work (like new issues that
> needs triage). … That repo will just be you, the agent.

The work in flight then, the first tasks and the open questions are all
done or settled. The owner's product direction for disco-vm, macOS and
provider-hosted sandboxes is on discobox-ai/discobox#42 and its ADRs.

## Lessons from the old lead, and where they live now

| Lesson | Now in |
|---|---|
| One ranked table; "Your move" only once a PR is green | `table` skill; `CLAUDE.md` |
| Don't relay worker questions; judge a worker only by the bottom of its live screen, never scrollback | `CLAUDE.md`; `workers`, Read a worker's state |
| Close delivered issues yourself; CI fixes as PRs; rebase before any push; never merge; a relayed plan is not a go-ahead | `CLAUDE.md`, Rules that always hold |
| Approving credential requests (`--secret`, one path per route) | `workers`, Credential requests |
| Keep worker prompts short and task-only: the proxy judge clips them at 256 bytes and reads talk of credentials as handing out privileges | `workers`, Launch; `scripts/launch` |
| Leave the box's own `DISCOBOX_*` environment alone (owner, 2026-11-04) | `workers`; `scripts/launch` |
| A launch that prints an error can still make a box: look before launching again | `workers`, Launch |
| Build caches fill the disk | `workers`, Disk |
| Watch with one Monitor running `discobox-monitor pop --follow`, never a detached waiter | `watch` |
| On a loaded box tests time out: check the load before blaming code | `worker`, `fix-ci` |
