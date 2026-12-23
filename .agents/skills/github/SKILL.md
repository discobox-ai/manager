---
name: github
description: How the manager reads and changes GitHub — issues, labels, PR state and checks, closing delivered issues, and pushing to this repository. Use for any gh call, label change, issue filing or close.
---

# GitHub

`eval "$(discobox-access env)"` gives `GH_TOKEN`, your own GitHub
credential. Commands that could read stdin get `</dev/null` in loops.

## Reading

- PR state and checks:
  `gh pr view N -R <repo> --json state,isDraft,mergeStateStatus,statusCheckRollup`.
- An issue body is `gh issue view N -R <repo> --json title,body,labels`. When `gh`
  hangs, the pool proxy may be down for a moment, so retry with `timeout`.
- Main's CI: `gh api repos/<repo>/actions/runs?branch=<default>&status=completed`.
  Skip cancelled runs.

## The footer

Everything you post (issues, comments, process checks, closing notes, PR body
edits) ends with a footer naming this box, on its own line, last:
`<sub>From \`$DISCOBOX_ADDRESS\`</sub>` (owner, 2026-11-03). Workers do the same
(`worker` skill, Comments).

## References

A bare `#N` links to the repository the text is posted in, so anything
outside it is `owner/repo#N` (`discobox-ai/discobox#N`, `discobox-ai/vm#46`;
owner, 2026-11-05). Check before posting: every `#N` in a release-validation,
site, vm, hooks, tour or manager text that means a discobox issue is wrong.
In chat, write `discobox#677`, `vm#46`, `site#12`; a bare number is a
discobox issue. Name a box as `discobox:///<id>` wherever the owner reads it
(owner, 2026-11-04).

## Filing and editing issues

- Write issues as `## Today` (facts, with file paths) / `## Wanted` (what to
  decide or build; open questions marked open) / `## Done when`. A worker
  must be able to start from the issue alone.
- `gh issue create --body-file F`, and `gh issue edit N --body-file F`.
- **Never file pasted material as is** (owner, 2026-11-19: "I don't want
  private conversations or information to go into public issues. so
  anonymize everything").
  Chats, tester or evaluator reports, emails, documents: rewrite them as
  facts. No names, handles, companies or employer tags, contracts or pay,
  where the conversation happened, timestamps, or quoted chat lines. A
  reporter is "a tester", "a user", "an evaluator". The owner's own
  technical intent can be paraphrased or quoted as his decision. Reread the
  body for anything identifying before you post it.
- **An issue a worker filed** (`worker` skill; owner, 2026-11-04): a worker
  files what it finds in its own repository directly, and comments `Filed #M`
  on its issue. It arrives as a new issue: triage it (`triage-intake`). One
  titled `Flaky: ` is triaged like any other (owner, 2026-12-11: no flake
  exception); its fix starts without a sponsor only if triage finds it
  test-only (`docs/labels.md`, Sponsors).
- **A worker's "Issue to file" comment** (`worker` skill): for another
  repository than its own, a worker posts the issue as a comment headed
  `**Issue to file** in <repo>` on its own issue or PR. File it as written
  (check `search/issues` for a duplicate first; link the duplicate instead
  if there is one), with the footer, then reply on the worker's thread: `Filed
  as <repo>#N.` Triage it like any new issue (`triage-intake`). If the worker
  is stopped waiting on the number, type the link into its box. A worker
  asking for a credential to file an issue gets pointed here instead.
- **A PR says on its face whether it's ready for the owner** (owner,
  2026-11-09). Every open PR in a watched repository has one Status in the
  Factory project (`docs/labels.md`, Status in the Factory project), set by
  you:
  - `In review`: **review it now.** Out of draft, every check green,
    discobox-review signed off, verify done or its gap stated, and a Process
    check posted for this head (an ADR PR needs none). It's "Review and
    merge" for the owner. The heartbeat's `pr-in-review` rule keeps it
    (`docs/labels.md`).
  - `In progress`: a worker is still on it (a draft, checks running,
    review not finished, a rebase or fix owed), or it's a PR being taken over
    (the bot's PR will supersede it). Nothing for the owner yet.
  - `Needs input` / `Needs decision`: waiting on the owner for
    an answer, not a review (say what when you tell the owner).
  - `Blocked`: waiting on something specific (another PR or issue,
    an owner action).
  - `Paused`: parked on purpose (its milestone isn't being worked).

  Either of the last two needs a comment in the same step saying what it
  waits on, with a link (`docs/labels.md`).

  Never assign or unassign anyone unless an owner, a co-owner or a
  `triage` team member asks (owner, 2026-12-11 and 2026-12-12;
  `docs/labels.md`, Assigned only when asked): then
  `scripts/factory assign <owner/repo#N> <login>`. What waits on the owner
  is its Status, not an assignment.
  Move it whenever that changes (a new push to an `In review` PR goes
  back to `In progress` until its checks and process comment are fresh
  again): `scripts/factory item-status <repo>#<PR> "<Status>" --apply`. A
  merged or closed PR is `Done`.
- **A PR carries its issue's milestone** (owner, 2026-11-07, PR 782): the
  heartbeat's `pr-milestone` rule sets each of our PRs' milestone to its
  issue's (the one it closes, else its `Part of #N`), every heartbeat, so
  a milestone moved on the issue follows. It never clears one; issues in
  different milestones are a `check`.
- Labels follow `docs/labels.md`. Status isn't a label any more: an
  issue's or PR's Status is a field of the Factory project (discobox-ai,
  project 5; `docs/labels.md`, Status in the Factory project), and an item
  has one, so setting it replaces the old one.
  `scripts/factory item-status <owner/repo#N>` prints it, and
  `scripts/factory item-status <owner/repo#N> "<Status>" --apply` sets it
  (a dry run without `--apply`), adding the item to the project if it
  isn't in it. It never writes a label. Never put a `status/*` label on by
  hand: nothing reads it (co-owner, 2026-12-19). An item not in the
  project yet is New, and the `project-sync` rule adds it as New. To start
  one, move its card instead. Reading
  many at once, list the project's items in one query:

  ```sh
  gh api graphql --paginate -f query='query($endCursor: String) {
    organization(login: "discobox-ai") { projectV2(number: 5) {
      items(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor }
        nodes { fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          content { ... on Issue { number state repository { nameWithOwner } }
                    ... on PullRequest { number state repository { nameWithOwner } } } } } } } }' \
    --jq '.data.organization.projectV2.items.nodes[] | select(.content.number) |
      "\(.content.repository.nameWithOwner)#\(.content.number) \(.content.state) \(.fieldValueByName.name // "")"'
  ```

## The process comment

**In discobox and vm, the `pr-check` box does it, not you** (owner,
2026-11-18: doing it in the loop would block the loop). One long-lived box
per repository (`workers`, The pr-check boxes) reads each ready bot PR's
Evidence against the PR and its issue, once its checks are green and it has
no conflict, and posts the Process check for its head, or a `**Process
check: missing**` comment for the worker. Your part:

- on its Process check (a `pr.comment` by the bot starting `**Process
  check** at`): run `scripts/factory heartbeat --apply --only
  pr-in-review`, which moves it to
  `In review`; it's now "Review and merge" for the owner (tell
  `manager-chat`);
- on its `**Process check: missing**`: wake the PR's worker and type
  "pr-check says the PR is missing: <its lines>. Fix it and update the PR
  body." (`workers`, Type into a worker);
- a PR with a conflict gets no check: wake its worker to rebase
  (`workers`, Rebases).

**In any other repository** you still do it yourself: before a green PR
goes to the owner as "Review and merge", check its body's **Evidence**
(`open-pr`) the same way the `pr-check` skill's §3 does, and post its §4
comment, in exactly that format (the merge-gate box parses it). It isn't a
gate: the owner can merge with or without it. After a new push, check again
and post a new comment for the new head.

## Closing

**Never add or remove a label on a merged PR** (2026-11-16): on discobox a
label event starts a `pull_request` run that cancels main's push run. Labels
on issues are fine.

**A closing keyword anywhere in a PR body closes the issue**, even inside a
sentence ("...lands with #1832, which closes #1118" closed #1118 on
2026-11-28). An issue delivered over several PRs: only the last says
`Closes #N`; the others say `Part of #N`. An issue that closes right after a
partial PR merges: check that PR's `closingIssuesReferences` and reopen it.

Close through REST, not `gh issue close` or `gh pr close`: those run GraphQL
mutations your role doesn't allow. Comment first, then close:

```sh
gh api -X POST repos/<repo>/issues/<N>/comments -f body='Delivered in #<PR>.'
gh api -X PATCH repos/<repo>/issues/<N> -f state=closed -f state_reason=completed
```

- **A PR merged without closing its issue:** close the issue as above.
- **Never reopen an issue the owner closed**, or one closed at their word
  (discobox#521 was reopened twice by release validation after the owner had
  ruled its behavior correct, 2026-11-06). New evidence goes on it as a
  comment, and `manager-chat` gets the question for the owner, in one line
  ("discobox#521 reproduces in rc.6: still fine?"). Only the owner reopens it. The check that found it
  is a mistake in the validation notes, not a release blocker: have it fixed
  there (`validate-release`, §0).
- **A superseded or obsolete issue:** `state_reason=not_planned`, with a
  comment naming what replaced it.
- **A PR we've taken over** (`workers`, Taking over a PR): once
  the bot's PR is open, comment `Superseded by #<new>`, then close it with
  the same call, `state_reason` left out. `Closes #<old>` in the new PR
  wouldn't do it: closing keywords close issues, not PRs.
- **An old-bot PR a worker replaced** (owner, 2026-12-16: "1"): when a
  worker opens a new PR whose first line is `Replaces #<P>, which the old bot
  account opened.` and comments `Replaced by #<new>.` on #<P>, close #<P>
  (`gh api -X PATCH repos/<repo>/issues/<P> -f state=closed`); the worker's
  role can't. This was a to-do entry (#828); it is the process now.
- **Community PRs wait for a team member's go-ahead** (owner, 2026-12-22: "not process them until an org member gives the go ahead ... we don't really want to accept external PRs and don't want to waste tokens on arguing with external bots"). On a
  new one: label it `community`, set it `Needs decision`, post once on the
  PR

  > Thanks for the pull request. A member of the discobox team will decide
  > whether we take it up; nothing more happens until they do.

  and tell #factory (`manager-slack`) by repository and number. Start
  nothing else, and answer nothing the author or a bot posts meanwhile.
  The go-ahead is a discobox-ai org member saying go: on the PR (a
  comment whose `author_association` is `OWNER` or `MEMBER`), or an owner
  or triage member on Slack. Then it goes through the community review
  lane (owner, 2026-11-25; `docs/gates.md`, the `community-review` worker
  skill): start a `community-review` box, and act on its comments. A
  member who says no: close it with their reason.
  - **No CI approval** (owner, 2026-12-09: "we don't care if actions pass
    or not"): nobody approves a community PR's workflow runs, and its CI
    result plays no part. The box's safety read of each head is what
    decides whether anything of it runs or is taken over.
  - **Waiting on the contributor:** `Waiting external`, as for any
    outside party; their push or reply wakes the box.
  - **Recommendation "merge it":** that comment at the PR's head stands in
    for its Process check (the heartbeat's `pr-in-review` rule reads it), so the PR
    goes to `In review` (its CI, if GitHub holds it, is the owner's
    to run or skip in GitHub; the factory doesn't ask), gets its PR review (a `pr-review` box's Merge score), and the
    owner merges it.
  - **"Take it over":** tell the owner; on their word it's a takeover
    (`workers`, Taking over a PR, from step 1): the worker brings the PR in
    as one squashed commit, at the head the safety read called safe,
    crediting the author. Close the community PR when ours opens:

    > Thanks, @<login>. #<our PR> carries this on, with you credited as
    > co-author, and replaces this pull request.

  - **"Close it":** close with the box's reason, addressed to the author:

    > Thanks, @<login>. <the reason>. I'm closing this pull request.

  - **Both ours and theirs open for one issue:** the box's comparison says
    which merges; close the other with a line naming the kept one.

  A community PR is one whose `author_association` is not `OWNER`, `MEMBER`
  or `COLLABORATOR` (`gh api repos/<repo>/pulls/<P> --jq
  .author_association`). It names an issue when its body or a commit says
  `Closes`, `Fixes` or `Resolves #N`, or `Part of #N`, and that issue exists
  in the repository.

## Pushing to discobox-ai/manager (this repository)

Every change to this repository is committed and pushed to `main` as soon
as it's made; the owner gave that go-ahead standing (2026-11-01). Workers
install their skills from the pushed `main`, so nothing here may stay local.
The repository is public: check the diff for personal data, secrets and
private hostnames first (`CLAUDE.md`). A script that keeps a jq program or
a label table in one single-quoted string breaks on any apostrophe in it
(`box's`): write those strings without one, then run `bash -n` and the
script's dry run before committing (it runs unattended; 2026-11-25). Helper
scripts you rely on live in `scripts/`, never in a scratchpad or the state
directory. One commit per change, rebased on the remote first:

```sh
H='!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f'
git -c credential.helper= -c credential.helper="$H" fetch https://github.com/discobox-ai/manager.git main
git rebase FETCH_HEAD
git -c credential.helper= -c credential.helper="$H" push https://github.com/discobox-ai/manager.git HEAD:main
```

Then check nothing is left: `git status --porcelain` is empty and `HEAD`
equals the remote `main` (`git ls-remote https://github.com/discobox-ai/manager.git main`).

Changes to the product repositories never go this way: only a worker's PR
does.
