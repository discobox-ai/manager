---
name: resume
description: Bring the factory back after /stop — clear the stop flag, start the boxes /stop stopped, and relaunch the loop, which picks up from GitHub, the boxes' tags and the queued events. Use when the owner says /resume, "resume", "start the factory again", or "carry on" after a stop.
---

# Resume the factory

Run in `manager-chat`. The reverse of `stop`, in this order, so the boxes
are up before the loop looks at them. Any pause the owner set
(`workers.paused`, `pausedExcept`) stays as it is.

## 1. Clear the flag

Remove a leftover `/workspace/manager/.git/index.lock` first if no `git` is
running (`stop` §2). Then set `workers.stopped: false` in `manager.yaml`,
commit and push (`github`, Pushing to discobox-ai/manager):

```sh
sed -i 's/^  stopped: .*/  stopped: false/' manager.yaml
```

## 2. Start the boxes `/stop` stopped

```sh
discobox ls --parent me --tag factory-stopped -q
```

For each: `discobox start <id>`, then `discobox tag <id> --rm
factory-stopped`. Start them one at a time, a few seconds apart, and keep
to `workers.max`: past it, leave the rest tagged, and the loop starts them
as slots free. Boxes that were already stopped before `/stop` have no tag
and stay as they were.

A box's harness restarts with its conversation; the loop nudges any it
reads idle mid-job (`workers`, Mechanical prompts).

**Long-lived boxes need re-arming at once** (2026-11-24): they lose their
watches and Monitors with the stop, and left alone they sit idle, get
stopped again as idle, and no PR gets a Process check, a score or a merge.
Right after starting each, type it the re-arm line (`recover` §4) and check
it acts on it. Norm sleeps 01:00–16:00 UTC: leave it paused then; it wakes
itself.

## 3. Relaunch the loop

`start` §4: `claude --bg -n manager-loop ... "/start-loop"`. It rebuilds
everything from GitHub, the tags and the queued events (`docs/state.md`),
and re-arms its Monitor and crons. Once it's up, tell it by SendMessage that
this is a resume after `/stop` at <time>: boxes it reads idle mid-job get
one line to carry on, a validation run cut short starts again, and nothing
that happened while stopped is assumed.

## 4. Say so

One line to the owner: resumed, how many boxes started, the loop's id.
