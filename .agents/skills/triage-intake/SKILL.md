---
name: triage-intake
description: How the manager handles incoming work — a new issue, an issue the owner points at, or a request in conversation. Use when an issue appears with no status label, or the owner asks for something to be done.
---

# Intake

## A new issue in a watched repository (no `status/*` label)

0. **Only in a migrated repository** (it has the `status/*` and `type/*`
   labels, `docs/labels.md`). In one that isn't, every issue looks new:
   start no triage there; start a `migrate-labels` worker instead
   (`workers`). At most `workers.triageMax` triage workers run at once, in
   the order `docs/gates.md` gives (flakes first). An issue a worker filed
   with the bot account is new work like any other; one titled `Flaky: `
   skips triage (`github`, Filing and editing issues).
1. **Start a triage worker:** `scripts/factory launch triage-issue --repo <repo>
   --issue <N> --apply` (job `triage`; `scripts/factory launch next` picks
   the next one, flakes first), in the same step, before the next event
   (2026-11-06: an issue sat unlabelled, noted but never triaged). If you
   can't (no slot, low disk), add it to `scripts/factory queue` with why.
2. **Its verdict** is a comment on the issue: proposed `type/*`, `area/*`
   and `priority/*`, a rewritten body if it was thin, and whether it needs
   an ADR or a decision.
3. **The verdict is applied by the heartbeat** (`scripts/factory heartbeat
   --apply`, rule `triage-verdict`; `docs/gates.md`, Triage verdict): its
   labels (one type, one priority, a `type/flake` at least
   `priority/high`), and the status its `Next` calls for (no
   `adr-fast-track` any more; owner, 2026-12-11: no fast track): `status/triaged` for work
   that's ready to deliver or needs an ADR (owner, 2026-12-11: triage ends
   at triaged; a person sponsors the work by assigning and readying it,
   `docs/labels.md`, Sponsors), `status/ready` plus `test-only` for a
   test-only fix ("ready to deliver, test only"), `status/ready` for a
   `type/flake` that's ready to deliver (no sponsor; owner, 2026-12-16:
   "make flaky tests never need a sponsor and also immediately go through"),
   `status/needs-decision` (a `tell the owner` line),
   `status/waiting-external` (below) or `status/blocked`. A re-triage never
   takes back a `status/ready` already on.
   Then it retires the triage box. `scripts/factory triage apply <repo> <N>
   --apply` does one by hand. A duplicate,
   a fix found, or a withheld security report is a `check` line: yours. Two
   `Next` values need more:
   - **"Needs … from the reporter"** (or another outside party: a vendor,
     an upstream fix): `status/waiting-external`, never `status/needs-input`
     or `status/blocked`. A reporter who is the owner, a co-owner or the bot
     isn't outside: that's `status/needs-input`, and the owner is told what
     to send (2026-12-11: seven such issues sat in waiting-external). The issue must carry a comment that **@-mentions
     that party and asks them directly** ("@login, could you send …"); "the
     reporter needs to send …" isn't one (owner, 2026-11-24). If the verdict
     didn't post one, post it. The heartbeat's
     `waiting-external` rule lists a labelled issue without one as
     `unasked`, takes the label off
     when they reply, and closes the issue after 30 days without.
   - **"Duplicate of #M"** (owner, 2026-11-24): keep the one the verdict
     names, copy anything only the other has into a comment on the kept one
     ("From #K: …"), then close the other with `Duplicate of #M.` as its
     comment and `state_reason=duplicate` (cross-repository: `owner/repo#M`).
     @-mention a reporter of the closed one in that comment, so they follow
     the kept issue. If the closed one had a box, retire it; if both had
     PRs, the kept one's PR goes on and the other is closed with a line
     naming it.

## The owner asks for something in conversation

- **A change to a product repository:** file an issue (Today / Wanted /
  Done when) with `status/triaged`, and give the owner its link: it starts
  when an assignee puts `status/ready` on it (owner, 2026-12-11; the bot's
  own `status/ready` sponsors nothing, `docs/labels.md`, Sponsors). If the
  owner or a co-owner says whom to assign, assign them (`scripts/factory
  assign`); the label is still theirs to put on. Then it starts by
  priority when slots are short. Don't wait for a milestone: asking is the go-ahead, and a
  missing milestone is only a one-line question for the owner (owner,
  2026-11-06).
  `manager-chat` files these and passes them on; the loop starts their
  workers. Don't make the change yourself.
- **A question about the state of things:** answer from GitHub and the
  workers, not from memory.
- **A change to the process:** edit `CLAUDE.md` or a skill in this
  repository, and push it (`github`, Pushing to discobox-ai/manager).

## The owner wants to work on something by hand

Start an ad-hoc box for them (`workers`, Ad-hoc boxes); nothing is filed
yet. To **prototype** something, it's a prototype box (`workers`, Prototype
boxes). When they say "submit" (in the box, or "submit box X" to you), the
box's `submit` skill files the issue and says what happens to the code;
apply its comment by `docs/gates.md`.

## The owner says an issue is blocking or urgent

Set `priority/critical`, and give it the next slot ahead of everything.
