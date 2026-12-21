---
name: triage-intake
description: How the manager handles incoming work — a new issue, an issue the owner points at, or a request in conversation. Use when an issue appears with no Status (New), or the owner asks for something to be done.
---

# Intake

## A new issue in a watched repository (Status `New`)

0. **Only in a migrated repository** (it has the `status/*` and `type/*`
   labels, `docs/labels.md`; the status labels are kept, though Status now
   lives in the Factory project). In one that isn't, every issue looks new:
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
   `priority/high`), and the Status its `Next` calls for, set in the
   Factory project (no `adr-fast-track` any more; owner, 2026-12-11: no
   fast track): `Triaged` for work
   that's ready to deliver or needs an ADR (owner, 2026-12-11: triage ends
   at triaged; a person sponsors the work by assigning and readying it,
   `docs/labels.md`, Sponsors), `Ready` plus the `test-only` label for a
   test-only fix ("ready to deliver, test only"), `Ready` for a
   `type/flake` that's ready to deliver (no sponsor; owner, 2026-12-16:
   "make flaky tests never need a sponsor and also immediately go through"),
   `Needs decision` (a `tell the owner` line),
   `Waiting external` (below) or `Blocked`. A re-triage never
   takes back a `Ready` an issue already has.
   The triage box is kept, asleep, until its issue closes (owner,
   2026-12-21: "I want to be able to go back and talk to the agent that did
   triage. So only delete when it's then issue is closed"); the `finished`
   rule retires it then. `scripts/factory triage apply <repo> <N> --apply`
   applies a verdict by hand. A duplicate,
   a fix found, or a withheld security report is a `check` line: yours. Two
   `Next` values need more:
   - **"Needs … from the reporter"** (or another outside party: a vendor,
     an upstream fix): `Waiting external`, never `Needs input`
     or `Blocked`. A reporter who is the owner, a co-owner or the bot
     isn't outside: that's `Needs input`, and the owner is told what
     to send (2026-12-11: seven such issues sat in waiting-external). The issue must carry a comment that **@-mentions
     that party and asks them directly** ("@login, could you send …"); "the
     reporter needs to send …" isn't one (owner, 2026-11-24). If the verdict
     didn't post one, post it. The heartbeat's
     `waiting-external` rule lists a `Waiting external` issue without one
     as `unasked`, moves it on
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
  Done when), set its Status to `Triaged` (`scripts/factory item-status
  <repo>#<N> Triaged --apply`), and give the owner its link: it starts
  when an assignee moves it to `Ready` in the Factory project (owner,
  2026-12-11; the bot's own move to `Ready` sponsors nothing,
  `docs/labels.md`, Sponsors). If the owner or a co-owner says whom to
  assign, assign them (`scripts/factory assign`); the move to `Ready` is
  still theirs to make. Then it starts by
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
