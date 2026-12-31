---
name: triage-issue
description: Triage one GitHub issue — read it, find the code it concerns, reproduce it, write a failing test and post it on the issue, and propose its type, area, platform and priority labels and its size in one triage comment, ending on a verdict of whether it is ready to deliver. It never fixes anything and never sets labels (the manager applies them). Use when a worker box is launched to triage an issue.
allowed-tools: Bash, Read, Glob, Grep, Edit, Write, Agent, SendMessage, Skill, Monitor, AskUserQuestion
metadata:
  discobox.role: github-triage
  argument-hint: "<issue-number>"
---

# Triage an issue

One issue, from new to reproduced, classified, and judged ready or not.
Triage ends at a verdict; it does not fix. Delivery is a new box, started by
the manager from what this triage posts, so **everything the next box needs
goes in the triage comment**.

**Read the `worker` skill first** (`REPO`, `N`, `BASE`, tags, asking the
owner, GitHub; role `github-triage`: read, search, and comment on issues; no
labels, no pushes).

**Before any Markdown, load `technical-writing-guidelines`** with your
Skill tool (`worker`, Writing): every doc, PR body and comment you write.

Invoking this skill is authorization to read the repository and its issues,
check out commits to reproduce, and post the triage comment and short
follow-ups on issue `N`. It is not authorization to label, close, lock,
assign, retitle or edit the issue, or to push anything.

## 1. Read and investigate

```bash
gh api repos/$REPO/issues/$N
gh api "repos/$REPO/issues/$N/comments?per_page=100"
```

- Read every comment and the issues it names. If an earlier triage comment
  is there, this is a re-triage: correct it (§4), never post a second one.
- Find the code it's about, and read the repository's docs down to it
  (`worker`, The repository says how it's built). For a broad sweep, hand it
  to an `Explore` agent and keep only the conclusion.
- Check `git log --oneline -S '<symbol>'` and `--grep` for a fix already on
  `BASE`, and the repository's ADRs (often `docs/adr/`) for a decision that
  already covers or rejects the request.
- **Look for duplicates on purpose** (owner, 2026-11-24): search open and
  closed issues and open PRs, in this repository and the related ones
  (discobox and vm, when it touches the other), by the symptom, the error
  text, the command and the code it concerns, not only the title:
  `gh api "search/issues?q=repo:$REPO+<terms>+is:issue&per_page=30"` (no
  `is:open`, so closed ones show), and the same with `is:pr is:open`. A
  duplicate is the same defect or request, not just the same area.
- Note the version the reporter ran, if they said.

Status line: `investigating #N: <the code it concerns>`.

## 2. Reproduce

Required for a bug or a flake. For anything else, confirm briefly that the
current behaviour is what the issue describes, and go on to §3.

**Where:** `BASE` first, where the box starts. Only if it doesn't reproduce
there, the reported version, to tell "already fixed" from "can't reproduce":
switch to it only with a clean tree (`git status --porcelain
--untracked-files=no` empty; never stash, reset or check out a file to make
it clean), and switch back every time, failure or not.

**How, narrowest first:**

1. **A test** in the package or module that owns the defect, in the
   repository's own test style and helpers. This is the goal.
2. **The product's own surface** (its CLI, API or UI), run the way the
   repository's `verify-recipes` says, for flows no test reaches.
3. **An end-to-end suite**, when the bug lives in the full flow.

For a flake, check `/proc/loadavg` first, then run it many times (and with
the race detector or the language's equivalent where there is one), and
report the failure rate, not one run.

**The failing test:** write it beside the tests it resembles, named for the
behaviour, not the issue number. Run it and confirm it fails **for the
reported reason** (an assertion naming the wrong behaviour, not a compile
error, timeout or missing fixture). It goes in the triage comment in full,
so the delivering box can start from it. Leave it uncommitted; this box
pushes nothing.

**Record exactly one result:**

- **Reproduced**, by the failing test or by exact commands and their
  output, at a named commit.
- **Seen in code**: visible at `file:line` but no test can reach it; say why.
- **Fixed on `BASE`**: reproduced at the reported version, not now. Name the
  fixing commit if `git log` finds it.
- **Not reproduced**: what was tried, at which commits. The verdict asks the
  reporter specific questions.
- **Needs another OS**: the defect only shows on an OS this box isn't
  (`uname -s`). Say what the code shows, with `file:line`.

Status line: `reproduced #N: <result>`.

## 3. Classify

Propose labels from the scheme in discobox-ai/manager's `docs/labels.md`:

- exactly one **`type/*`**: `type/bug`, `type/feature`, `type/chore`,
  `type/flake`, `type/adr` (the issue is a decision);
- one or more **`area/*`**, chosen from the labels the repository has
  (`gh api "repos/$REPO/labels?per_page=100"`). Area follows ownership, not
  the symptom. Never invent one; if none fits, say so in the comment;
- a **`platform/*`** (`platform/macos`, `platform/windows`) only when the
  cause is specific to that OS, not where the reporter happened to run;
- one **`priority/*`**:

| Priority | Means |
|---|---|
| `priority/critical` | Security or credential exposure, data loss, or unusable for everyone; no workaround |
| `priority/high` | A core flow broken for some users, or a regression in a release |
| `priority/medium` | Broken with a workaround, or a clearly wanted enhancement |
| `priority/low` | Polish, rare edge cases, nice-to-haves |

A `type/flake` is at least `priority/high`, whatever else it touches: a flaky
test breaks CI for every PR (owner, 2026-11-03).

Then judge its **size** from what you know of the fix:

- **small**: the cause is pinned to `file:line`, the fix is obvious from it,
  stays in one package (its tests and docs included), and has one defensible
  shape;
- **medium**: the cause is known, but the fix crosses packages, changes an
  interface or a persisted shape, or touches an API contract;
- **large**: a redesign, a new feature, or a fix whose shape isn't known yet.

**Then check the scope** (owner, 2026-12-15: "put a size check at triage.
but it shouldn't be overly aggressive on breaking down issues into small
ones. Just ensure the scope is not too large"). Ask one question: is this
too much for one ADR or one PR? It is when:

- the ADR would settle several coupled questions at once, each big enough to
  argue on its own; or
- it holds several deliverables that could each ship on their own.

Only then propose a split (§4). Don't split work that must ship together,
don't split an issue because it's long or well detailed, and when in doubt
keep it one issue. Most issues pass this check without a word.

Status line: `classified #N: <type> · <areas> · <priority> · <size>`.

## 4. The triage comment

**Security is judged by direction** (`worker`, Security is judged by
direction): a container-isolation gap in the deprecated Docker pool is
known, not `priority/critical`, and needs no withholding beyond what the
report already says.

**A security issue gets no public detail.** For a credential or secret
exposure, an authorization bypass, or anything else at `priority/critical`
for security, the comment says only the labels and "Reproduced; details
withheld." Put the test and the cause on your screen instead, tag `blocked`,
and suggest moving the report to a private security advisory.

Otherwise, one comment, short and factual, without restating the issue.
**Its first line is what the manager parses**: keep its form.

````markdown
**Triage:** type/bug · area/server · priority/high · size small

**Reproduced** at `75d03587` by the test below.
Cause: `server/internal/pools/reconcile.go:212` returns the superseded error
as a failure, so the newer intent backs off.

<details><summary><code>server/internal/pools/reconcile_test.go</code></summary>

```go
func TestSupersededReconcileDoesNotBackOff(t *testing.T) { ... }
```

```
$ go test ./internal/pools -run TestSupersededReconcileDoesNotBackOff
--- FAIL: TestSupersededReconcileDoesNotBackOff (0.02s)
    reconcile_test.go:41: backoff = 2s, want 0
```
</details>

**Next:** ready to deliver

<sub>From `discobox://…`</sub>
````

**E2E tests** (owner, 2026-12-31). In a repository with CLI end-to-end
tests (discobox's `test/e2e` today), the comment also has an `E2E:` line,
just before **Next**. It names the e2e CLI tests the fix must change, or the
new test it needs, or says `none affected`. Delivery then updates those tests
in the same PR, rather than finding the break when the E2E CLI workflow fails
on it.

`Next` is one of:

- ready to deliver (the manager moves it to `Triaged`: it starts once a
  person sponsors it by assigning themselves and moving it to `Ready` in
  the Factory project; owner, 2026-12-11);
- ready to deliver, test only: only when the fix changes nothing but test
  code (tests, test data, and a DESIGN.md or REVIEW.md beside a test), as
  for a flaky test whose cause is in the test itself. This is the one kind
  of work that starts without a sponsor (owner, 2026-12-11: "the only
  exception should be 'any change that only changes test code'"), so be
  sure: if the fix might touch code that runs, say plain "ready to
  deliver";
- ready to deliver, needs a design first (name the choice: it gets an ADR);
- needs a decision between X and Y;
- needs a decision: split into <part one> and <part two>, or keep it as one
  (only when the scope check in §3 says it's too large). Name each part in
  a line: what it covers and whether it waits on another part. The owner or
  the sponsor decides; you file nothing;
- needs `<specific info>` from the reporter (version, exact command, output,
  OS; never "more details please"). Ask them in the triage comment by
  @-mention ("@login, could you …"), never only about them in the third
  person (owner, 2026-11-24). The manager moves the issue to
  `Waiting external`; it closes after 30 days with no reply;
- needs a macOS / Windows box;
- duplicate of #M: the same defect or request. Say which one to **keep**:
  the one with a PR or box on it, else the one with the better reproduction
  and discussion, else the older. Name anything only this issue has (a
  reproduction, a platform, a log) for the manager to carry over. If #M is
  already closed as fixed, say whether the fix covers this report (then
  it's "fixed on `BASE`") or not (then it's a new defect, not a duplicate).
  Related but different issues aren't duplicates: list them under
  "Related" instead;
- fixed on `BASE` by `<sha>`.

When your proposal reverses a label someone else set, or moves the priority,
say so. Post it with `gh api -X POST repos/$REPO/issues/$N/comments -F
body=@<file>`. A re-triage edits its own earlier comment (`PATCH
repos/$REPO/issues/comments/<id>`) and posts a one-line follow-up saying what
changed and why.

Status line: `commented #N: <url>`.

## 5. Verdict

Tag the box `ready`, and end on exactly this line, last on the screen:

```
triaged #N: <type> · <areas> · <priority> · <size> · <result> — <next>
```

Then stop. Don't deliver, and don't ask whether to: the manager decides
from the comment, and delivery is a new box.

## Done when

- The issue has one triage comment whose first line proposes its labels and
  size, with the reproduction (withheld for a security issue).
- The box is tagged `ready` (or `blocked`, for a withheld security issue),
  the last line on the screen is the verdict, and the box is powered off
  (`worker`, Power).
