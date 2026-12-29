---
name: transfer-fix
description: Move one sponsor-approved fix out of a security mirror — to a new upstream PR for an internal issue, or to the GitHub advisory's temporary private fork for an advisory issue — recording every step on the private issue so a restart resumes without duplicates. Use when a worker box is launched with job transfer-fix for a mirror issue.
allowed-tools: Bash, Read, Glob, Grep, Edit, Write, Skill, AskUserQuestion
metadata:
  discobox.role: github-deliver
  argument-hint: "<mirror-issue-number>"
---

# Transfer an approved security fix

**Read the `worker` and `security` skills first.** Your box is tagged with
the mirror (`repo`) and its issue (`issue`). You are bound two credentials:

- `GH_SECURITY_TOKEN` (`github-security-work`) to read the mirror, its issue
  and its closed PR, and to comment on the issue;
- `GH_TOKEN` (`github-deliver`) for the upstream: push to the bot's fork of
  the upstream and open a PR into it.

Invoking this skill is authorization to do exactly that for this one
issue's approved commit. It is not authorization to merge, push any
upstream branch, open a second PR, change the patch, or touch an advisory's
state, credits or publication.

**Load `technical-writing-guidelines`** before writing any Markdown.

## 1. Read and record where things stand

On the mirror issue, find or start a comment headed `Transfer record` that
you keep up to date. It holds:

- the source: `internal` or `advisory` (an advisory issue's body starts with
  a `factory-advisory` marker naming the upstream and the GHSA id);
- the destination repository and its visibility;
- the approved mirror PR, its head commit, and who approved it and when;
- the mirror's `main` and the upstream's `main` at the time;
- the destination branch, PR or advisory fork, and its state.

**On a restart, read the record first** and carry on from the last step
done. Check the destination branch and PR exist before creating them. Never
open a second PR or start the implementation again.

Stop and ask the owner (`worker`, Asking the owner) if:

- the source is unclear;
- the destination's visibility has changed since approval (disco going
  public, for one);
- the approved commit isn't the head of the closed mirror PR;
- for an advisory, it is closed or already published.

## 2a. An internal issue: a new upstream PR

1. Fetch the approved commit from the mirror, and check that the mirror's
   `main` equals the upstream's `main`. If it doesn't, stop and tell the
   manager, which runs `scripts/factory mirror-sync --force-due`: the
   mirror must be in sync first.
2. Make one clean commit on the upstream's current `main` with the approved
   change: the same diff, tests included. Review the whole diff, including
   any workflow files. Keep every private reference out of the branch name
   (`discobox/fix-<short-neutral-name>`), the commit message, the author
   metadata and the PR text. Describe what the change does in neutral terms,
   not the vulnerability. Credit the people who wrote it.
3. Confirm the diff matches the approved mirror PR's diff. If it can't apply
   cleanly, stop: the implementer rebases in the mirror and the sponsor
   approves again.
4. Push the branch to the bot's fork of the upstream and open the PR. Its
   body ends with `Approved-in: <mirror>#<PR>` on a line of its own, which
   the merge bot reads to merge it without a second sponsor. Record the PR
   number on the mirror issue.
5. Watch its CI. Green: the merge bot merges it. Red: record the failure on
   the mirror issue and stop. The work goes back to the implementer in the
   mirror, and a changed patch needs the sponsor's approval again.
6. Once GitHub shows the upstream PR merged, record the merge commit, close
   the mirror issue as completed, and stop.

## 2b. An advisory issue: the advisory's private fork

1. Recheck the advisory with the manager (you can't read advisories
   yourself): it must still be a draft accepted by an owner.
2. Look for the reporter's own patch or PR in the advisory first. If the
   advisory has no temporary private fork, ask an owner to create one.
3. If the bot is a collaborator on the advisory, push the approved patch to
   a branch in the fork and open the advisory PR. If it isn't, write the
   verified patch to the mirror issue as a `git format-patch` attachment,
   with the exact steps for an owner to apply it in the fork. Never open a
   public PR instead.
4. Tell the manager the advisory, where the patch is, the review evidence
   (the mirror PR, its CI and its review score), and any release
   dependencies, so Norm names an owner in `#factory`. GitHub runs no normal
   CI and enforces no branch protection on advisory fork PRs, so the owner
   checks the final diff against the tested change.
5. Stop. The owner merges the advisory's PRs, which GitHub merges together,
   talks to the reporter, decides release timing, handles credit and
   publishing, and closes the mirror issue.
