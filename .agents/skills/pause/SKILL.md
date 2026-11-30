---
name: pause
description: Pause new work. No new triage or delivery box starts except for the issues the owner names; work already running carries on, and the loop keeps handling events. Use when the owner says /pause, "pause", "stop new work", "focus only on X", or "stop all other work". /start lifts it.
---

# Pause

Run in `manager-chat`. A pause is lighter than `/stop`:
- **The loop keeps running.** It still merges, retires and labels.
- **The long-lived boxes keep running.**
- **Only new boxes are held back.** `scripts/factory launch` refuses any triage or
  delivery box for an issue outside `pausedExcept`.

`/start` lifts it.

## 1. Set it

In `manager.yaml`:
- `workers.paused: true`.
- `workers.pausedExcept`: the bare issue numbers the owner wants worked
  anyway. Use `[]` for none. vm issues go in by their number too.
- A one-line comment above them with the date and the owner's words.

Commit and push (`github`, Pushing to discobox-ai/manager).

## 2. Stop the other boxes, only if the owner said so

By default, work in progress carries on. If the owner asked for everything
else to stop ("stop all other work"):
- Stop each running worker box whose issue isn't in `pausedExcept`.
  - Leave out the long-lived boxes and the owner's own (`job=adhoc` or
    `prototype`).
  - Check each box's `/tmp` first (`workers`, Retire).
- Record each stopped box in
  `~/.local/state/discobox-manager/paused-boxes.json` (`[{"id": …, "job":
  …, "issue": …}]`).

`/start` starts the boxes in that file again.

## 3. Tell the loop, and the owner

- **The loop:** SendMessage it the owner's words. Its next launches follow
  the flag; it doesn't need restarting.
- **The owner:** one line saying paused, what's exempt, and how many boxes
  were stopped.

Adding an issue to the exemptions later is a one-line change to
`pausedExcept`, pushed.
