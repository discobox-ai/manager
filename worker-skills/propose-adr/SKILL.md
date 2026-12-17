---
name: propose-adr
description: Draft an Architecture Decision Record as Proposed for one issue, in its own PR, and stop once that PR is green — no implementation. Use when a worker box is launched to propose the design for an issue ("ADR only").
metadata:
  discobox.role: github-deliver
---

# Propose an ADR

**Read the `worker` skill first** (`REPO`, `N`, `BASE`, tags, GitHub).

**Before any Markdown, load `technical-writing-guidelines`** with your
Skill tool (`worker`, Writing): every doc, PR body and comment you write.

This is the ADR alone. Every design question gets its ADR this way, in its
own PR, and a `deliver-issue` worker implements it only after that PR
merges. There is no fast track that puts an ADR and its code in one PR
(owner, 2026-12-11: "Remove that. We don't want it anymore."); an issue
still labelled `adr-fast-track` gets this skill like any other.

1. **Read the issue.** It names the questions the ADR must settle. Read the
   repository's ADR process (its `docs/adr/README.md` or wherever its
   `AGENTS.md`/`CLAUDE.md` points), the ADRs the issue cites, and those they
   relate to.
2. **Read the code** the decision touches, so every claim about today is
   checked against `BASE`, with file paths. Design for discobox on its own:
   discobot's repository is archived, so don't rely on it, or on an ADR's
   plans for it, for anything (co-owner, 2026-12-13: "we should ignore
   discobot entirely because the repo is archived").
3. **Write it as `Proposed`**, with the repository's ID scheme. Answer each
   question the issue lists. Mark anything left to implementation as open,
   never decided by default. Record the alternatives you rejected and why.
   Add it to the index if the repository keeps one.
4. **One PR, the ADR alone** (and its index line), from
   `discobox/issue-N-adr`, with `open-pr`. Title `docs(adr): propose <id>,
   <the decision in a phrase>`. The body says `Part of #N`, never `Closes`.
5. **Stop** once it's green: tag `ready`. Don't implement, and don't mark it
   Accepted. The issue's assignee, its sponsor, reviews the PR and approves
   it; an owner's approval also counts (owner, 2026-12-11: "it is the
   assignee's responsibility to review and approve the ADR"). The merge bot
   merges it once it's approved, which accepts the ADR. Then a
   `deliver-issue` worker marks it Accepted and implements it. Review
   comments come from the sponsor as well as the owner: answer them and
   revise the ADR the same way. Its Merge score uses the ADR rubric
   (`pr-review` §5a): implementation detail you leave open costs nothing.

A question the ADR can't settle without the owner (a product or trust
choice) is asked as `worker` says, and recorded in the PR body once
answered.
