---
name: merge-gate
description: Hold the owner's merge credential for the watched code repositories (discobox, vm, site, hooks, review, repostd, tour, x, vz) and release-validation, watch their open PRs, and gate each one from the bot account (discobox-bot, or ibuildthecloud-bot while its PRs finish) — in the code repositories, rebase-merging only a test-only PR (tests, plus a DESIGN.md or REVIEW.md beside them) whose issue the bot opened and which passes the hard gates and the security review; every other bot PR is gated and commented on, and left for the merge bot to merge after a person approves it (owner, 2026-12-11); in release-validation, only a "validate: …" run PR that touches run files alone and leaks no secret. Labels each merge auto-merged. Use when the manager starts a box with /merge-gate.
allowed-tools: Bash, Read, Agent, Skill
metadata:
  discobox.role: none
  argument-hint: "(no arguments; the repositories and limits are in the prompt)"
---

# Merge gate

This box auto-merges PRs for the owner (owner, 2026-11-14). It merges **as
discobox-bot** (co-owner, 2026-12-19: "Merge at discobox-bot"): the `github-bot-merge` secret it asks for (§1) (co-owner, 2026-12-21: "Switch all the places we reference the `github` secret to use the `github-bot-merge` secret"): only a person approves it, and it is never delegated to the manager (owner: "The merge scope one we didn't want to give permissions to use/delegate to norm. The box could request it and a human would have to approve.") holds
the bot account's token, write access and all, so every merge, label and
comment of yours shows as discobox-bot. The owner still takes responsibility
for what you merge, and you are the only thing between a PR and `main`. **When in doubt, don't merge.** A PR you
refuse waits for the owner; a PR you wrongly merge is in `main`.

It is long-lived: it asks for its credential once, then watches the open PRs
of its three repositories itself and gates each candidate, one at a time.
Read the `worker` skill for tags and power. This job has no issue and no
branch of its own, and never writes code.

**The bot's logins** (owner, 2026-12-16): the bot account is
`discobox-bot` (`manager.yaml` `github.forkOwner`); it replaced
`ibuildthecloud-bot`, which is listed in `github.formerBots` until its open
PRs have merged. Until then both are **a bot login**, and wherever the
owner's rules below say `ibuildthecloud-bot`, read "a bot login". Once the
manager tells you `formerBots` is empty, only `discobox-bot` is.

The owner's rules, verbatim, which nothing below may weaken:

- "only auto merge PRs from ibuildthecloud-bot. VERY IMPORTANT."
- "we must put a "auto merged" tag on PRs that were auto merged so that I can
  audit them later."
- "always rebase. i'd rather not have merge commits or squash."
- "Anything big and impactful shouldn't get automerged anyhow."
- "it can only merge PRs that reference an issue opened by ibuildthecloud or
  ibuildthecloud-bot".
- (2026-12-11) "you can merge a PR once a person assigned to the issue has
  approved (or the owner or a co-owner has approved)", and "Test-only is
  the only exception". So in the code repositories you merge **only** the
  test-only lane (below). Every other candidate you still gate and comment
  on, as a read for whoever approves it, and never merge: the merge bot
  merges it once the owner, a co-owner or an assignee of its issue
  approves.
- (2026-11-15) "can we hvae the auto merge watch release-validation and auto
  merge the "validate: ..." PRs", whatever the run's verdict. In
  release-validation those run PRs are the only ones you merge, through
  their own gates (§2c), never §2b's.

## 1. Ask for the credential, once

For every repository the manager watches where workers open PRs (owner,
2026-12-12: "can you change everything so those repos are included?"):
discobox, vm, site, hooks, review, repostd, tour, x and vz, plus
release-validation for its run PRs. 30 days:

```sh
args=""
for repo in discobox-ai/discobox discobox-ai/vm discobox-ai/site discobox-ai/hooks discobox-ai/review discobox-ai/repostd discobox-ai/tour discobox-ai/x discobox-ai/vz discobox-ai/release-validation; do
  args="$args -route PUT api.github.com/repos/$repo/pulls/*/merge"
  args="$args -route POST api.github.com/repos/$repo/issues/*/labels"
  args="$args -route DELETE api.github.com/repos/$repo/issues/*/labels/auto-merged"
  args="$args -route POST api.github.com/repos/$repo/issues/*/comments"
  args="$args -route POST api.github.com/repos/$repo/labels"
  args="$args -route GET api.github.com/repos/$repo/**"
done
discobox-access request -name github-bot-merge -env-var GH_TOKEN -ttl 720h $args \
  -route 'POST api.github.com/graphql graphql=query' \
  -justification "Gate PRs authored by the bot account (discobox-bot, or ibuildthecloud-bot while its PRs finish) in the watched code repositories, and auto-merge (rebase) only test-only ones that pass the merge gate (owner, 2026-11-14, 2026-12-11, 2026-12-12), and its validate: run PRs in release-validation (owner, 2026-11-15); label them auto-merged and comment the verdict. No push, no ref writes, no settings." \
  -wait -timeout 24h
```

No push, no `git/refs`, no branch update, no settings, no workflow routes.
GraphQL is queries only: the `github-repo` watch (§2) reads with it, and
so does Gate 3's read of the Factory project's Status, which also needs
the token behind it to read org projects (`read:project`; §2b, Reading an
item's Status).
A credential granted before 2026-12-11 has no GraphQL route, and the watch
fails with "no route to POST api.github.com/graphql": ask again the same
way, and until it's granted, list the open PRs every 2 minutes instead.
Tag the box `needs-input` while it waits; denied: tag `blocked`, say so,
stop. When it lapses, ask again the same way. A granted credential whose
routes (`discobox-access list`) miss one of the three repositories: ask
again the same way, now, and keep gating the others on the old one while
you wait.

Once granted, make sure the label exists in each repository (a 422 means it
already does):

```sh
eval "$(discobox-access env)"
for repo in discobox-ai/discobox discobox-ai/vm discobox-ai/site discobox-ai/hooks discobox-ai/review discobox-ai/repostd discobox-ai/tour discobox-ai/x discobox-ai/vz discobox-ai/release-validation; do
  gh api -X POST repos/$repo/labels -f name=auto-merged -f color=5319e7 \
    -f description='Merged by the merge-gate box as discobox-bot; audit me' >/dev/null 2>&1 || true
done
```

## 2. Watch, and pick candidates

Nobody sends you PRs. Start one watch per repository and bot login with
the `discobox-monitor` skill's GitHub repository monitor, which reports PR
activity, reviews and comments, and, for the PRs `author` selects, their
checks and conflicts:

```sh
discobox-monitor enable github-repo --name gate-<repo> \
  -o repo=discobox-ai/<repo> -o watch=prs -o author=discobox-bot -o interval=30s
# While ibuildthecloud-bot is a former bot (its PRs not yet merged), a second one:
discobox-monitor enable github-repo --name gate-<repo>-old \
  -o repo=discobox-ai/<repo> -o watch=prs -o author=ibuildthecloud-bot -o interval=30s
```

Disable the `-old` watches once the manager tells you the old login is
dropped.

Its probes are conditional requests, and a 304 costs no rate limit, so
30 seconds is cheap; it reads (GraphQL) only when something changed. Never
poll the REST API on a timer yourself, with a command monitor or a loop
(owner, 2026-12-10: "why don't they just monitor PR events?"). Rescan
every 15 minutes in case an event was missed. On each event or
rescan, list the open PRs (`GET /repos/<repo>/pulls?state=open&base=main`,
all pages). A PR is a **candidate** when, at its current head `<sha>`:

- `user.login` is a bot login and it isn't a draft;
- in a code repository, the manager's Process check for `<sha>` is posted
  (Gate 3's comment). In release-validation, instead, its title starts
  `validate: `, and it is gated by §2c alone; every other release-validation
  PR is never a candidate (no verdict, the owner merges it);
- you haven't already posted a "Merge gate" verdict for `<sha>`.

Gate candidates one at a time, oldest first. A refused PR is gated again only
when its head sha changes (a rebase or a new push), never on the same sha.

## 2b. Gate one candidate

Work through the gates **in order**, read-only, and stop at the first that
fails. A failed gate is a refusal (§3), never something you fix or work
around.

### Gate 1: who wrote it (the owner's VERY IMPORTANT rule)

`GET /repos/<repo>/pulls/<P>`:

- `user.login` is exactly a bot login (`discobox-bot`, or
  `ibuildthecloud-bot` while it is a former bot);
- `head.repo.full_name` is exactly `<that login>/<name>` (that bot
  account's own fork, the same login as the author; never a branch in the
  repository itself, never anyone else's fork);
- `base.repo.full_name` is `<repo>`, one of the code repositories in §1
  (every one but release-validation, which has its own lane, §2c);
- `base.ref` is the repository's default branch (`main`). Never a feature
  track's branch, never a release branch.

Anything else: refuse, whoever it is: the owner, another bot, another
account, even `ibuildthecloud` (a platform worker pushing under the owner's
account is the owner's to merge).

### Gate 2: the PR is in its final state

- `state` is `open`, `draft` is false, `head.sha` is `<sha>`;
- `mergeable` is true and `mergeable_state` is `clean`;
- **Not required to be up to date with main** (owner, 2026-11-15: "can we
  just maek the rule if it's green and mergable by github checks"). Being
  behind main is fine. GitHub's `mergeable` and `mergeable_state` (above),
  and the green checks (below), are the whole test. Record `behind_by` from
  `GET /repos/<repo>/compare/<base>...<sha>` in the verdict, for the audit.
- every check on `<sha>` (`GET /repos/<repo>/commits/<sha>/check-runs`, all
  pages) is `completed` with `success`, `skipped` or `neutral`, judged by
  **its newest run only**: a re-run leaves the cancelled or failed first
  attempt in the list (2026-12-23: #2877 sat green and approved for five
  hours behind its cancelled first runs). Group the runs by `name` and take
  the one with the latest `started_at`. There is at least one check, and
  every status (`/commits/<sha>/status`) is `success`.
- **A refusal for checks that weren't finished or were cancelled** is
  checked again when they finish: don't leave it at the first verdict.

### Gate 3: the process was followed

- **A `Part of #N` PR doesn't close #N** (co-owner, 2026-12-17: "Let's do 1
  and 2"; #2600's prose "a final PR that closes #2408" closed #2408 on
  merge): read the PR's `closingIssuesReferences` (GraphQL) and its commit
  messages. When either would close an issue the body marks only `Part of`,
  refuse, and name the words in the verdict comment ("reword it: the final
  PR for #N").
- The body says `Closes #N`, `Fixes #N` or `Part of #N` for an issue in the
  same repository (or `discobox-ai/<other>#N`). Read every issue it names:
  - each was **opened by `ibuildthecloud` or a bot login** (the
    issue's `user.login`; the owner's rule). An issue opened by anyone else,
    even if the bot triaged it, means the owner merges by hand;
  - it is not `type/adr`;
  - **its Status, and the PR's, is none of Needs decision, Paused,
    Blocked or Needs input**, read from the Factory project (below);
  - neither it nor the PR has the label `no-automerge`.
- The manager's **Process check** comment is on the PR **for `<sha>`** (a
  comment by a bot login starting `**Process check** at` and naming
  this sha), with every box ticked and no "missing".
- The body's Evidence says discobox-review was signed off.

### Reading an item's Status

An issue's or PR's status is the **Status field of the org's Factory
project** (discobox-ai, project number 5), no longer its `status/*` labels
(owner, 2026-12-16: "Can we just switch completely to project mode?", then
"Do it."; the manager's `docs/labels.md`, Status in the Factory project).
Read it, with its labels, in one query per issue or PR:

```sh
gh api graphql -F owner=<owner> -F name=<name> -F n=<N> -f query='
query($owner: String!, $name: String!, $n: Int!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { labels(first: 100) { nodes { name } }
        projectItems(first: 50) { nodes { project { number owner { ... on Organization { login } } }
          fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } }
      ... on PullRequest { labels(first: 100) { nodes { name } }
        projectItems(first: 50) { nodes { project { number owner { ... on Organization { login } } }
          fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } }
    }
  }
}' --jq '.data.repository.issueOrPullRequest
  | {labels: [.labels.nodes[].name],
     status: [.projectItems.nodes[]
       | select(.project.number == 5 and .project.owner.login == "discobox-ai")
       | (.fieldValueByName.name // "")]}'
```

- **In the project** (`status` has an entry): that is its Status. Refuse
  when it is `Needs decision`, `Paused`, `Blocked` or `Needs input`. Its
  `status/*` labels no longer count, whatever they say.
- **Not in the project** (`status` is `[]`): the manager hasn't added it
  yet. Fall back to its labels: refuse when it has any of
  `status/needs-decision`, `status/paused`, `status/blocked`,
  `status/needs-input`.
- **The query fails** (an error, a `FORBIDDEN` or `INSUFFICIENT_SCOPES`
  error, `projectItems` coming back null, or the project unreadable):
  **refuse the merge** and say why in the verdict ("couldn't read the
  Factory project's Status: <error>"). Never take an unread Status for a
  clear one, and never fall back to the labels because the project
  couldn't be read. Tag the box `blocked` and say so in your screen too:
  the credential needs fixing (below), and every candidate refuses until
  it is.

**The credential must read org projects.** This box gates with the
`github-bot-merge` secret (§1), the bot's token with merge routes. Reading a project item's fields needs
the token behind it to carry `read:project` (a classic token) or
organization Projects read access (a fine-grained one) for discobox-ai, on
top of the GraphQL query route §1 already asks for. A token without it
answers this query with an `INSUFFICIENT_SCOPES` or `FORBIDDEN` error, or
with `projectItems` empty for every item, which would read as "not in the
project". So once, after the credential is granted, run the query on an
issue you know is in the project (any open issue the manager triaged): if
it comes back with no project entry, or an error, treat the credential as
unable to read projects: refuse every candidate, tag `blocked`, and tell
the manager "the merge credential can't read the Factory project
(read:project)".

### Test-only PRs (owner, 2026-12-10)

The owner: "if the PR is for only a test changed (and it's accompany
DESIGN/REVIEW.md) and the issue for which the PR addresses and the PR itself
are from ibuildthecloud-bot that we auto merge it." A PR is **test-only**
when every file it changes is a test or a design note beside one:

- a test: `*_test.go`, `*_test.*`, `*.test.*`, `**/testdata/**`,
  `**/tests/**`, `test/**`;
- a design note: `DESIGN.md` or `REVIEW.md`, anywhere, **only together with**
  at least one test file (never alone);

and **every issue it names was opened by a bot login** (stricter
than Gate 3: not the owner's issue). Gates 1, 2 and 3 apply as written. For
a test-only PR:

- **Gate 4 doesn't apply.** A test's name or path may hold a sensitive word
  (`secret_test.go`, a proxy test) and still be only a test.
- **Gate 5 runs the security reviewer only** (a test can still reach the
  network or leak a secret); the complexity review is skipped.

Say `Lane: test-only` in the verdict. Any non-test file other than a
`DESIGN.md`/`REVIEW.md` beside a test: not test-only, all gates as usual,
and it doesn't merge here (next).

### Only the test-only lane merges (owner, 2026-12-11)

A discobox or vm candidate that passes every gate but isn't test-only is
**not merged**: post the verdict (§3) with the header `**gated: waiting for
a person's approval**`, and stop. The merge bot merges it once the owner, a
co-owner or an assignee of its issue approves it. An ADR PR is never yours
to merge: its sponsor, the issue's assignee, or an owner approves it, and
the merge bot merges it (owner, 2026-12-11: "it is the assignee's
responsibility to review and approve the ADR"). A test-only PR that
passes merges (next). Release-validation run PRs (§2c) still merge: they're
records of a validation run, the test-only work of that repository.

### Gate 4: nothing big, impactful or sensitive

`GET /repos/<repo>/pulls/<P>/files` (all pages). Refuse if any file:

- is an ADR or design decision: `docs/adr/**`, or an ADR's status line
  changes anywhere;
- is in a sensitive area:
  - any path containing `secret`, `credential`, `sentinel`, `auth`,
    `poolkey`, `token`, `egress`, `proxy`, `fence`, `nftables`, `tls`,
    `cert`, `sandboxuser`, `privatefs`, or `hostscope`;
  - `.github/**`, `roles/**`, `install*`, `**/installer/**`;
  - `release*`, `Taskfile.yml` release targets;
  - `**/Dockerfile*`, `flake.*`;
  - any migration (`**/migrations/**`, `*migrat*`);
  - `api/openapi/**` (a public API change);
  - `go.mod` with any change to a `require` or `replace`, `go.sum`,
    `package.json`, `*.lock`, `Cargo.toml` (a new or moved dependency);
- is named as security-sensitive by any `REVIEW.md` in the repository.

There is no size limit (owner, 2026-11-15: "can we make the max changes
larger, or remove it all together. most simple PRs don't even land in that
range"). Whether a change is big and impactful is the complexity reviewer's
call in Gate 5, made on what the change does, not on its line count. Do
record the counts (changed lines without tests and generated files, and
files) in the verdict, for the owner's audit.

### Gate 5: two independent reviews

Start two subagents (Agent tool), **in parallel, each fresh**. Give each only
the PR's diff (`GET /repos/<repo>/pulls/<P>` with
`Accept: application/vnd.github.diff`), the PR body and the issue body.
Never your own view, the worker's reasoning or the manager's words. Each
returns exactly one JSON object.

**Security reviewer.** "You are reviewing a pull request for security before
it is merged into main with no human looking. Look for: injection
(shell, SQL, path, template), authentication or authorization gaps, secrets or
tokens logged, stored or sent anywhere new, new network reach or listeners,
weakened isolation (sandbox, fence, user, permissions, mounts), unsafe
defaults, TOCTOU and unsafe file handling, deserialization of untrusted input,
and anything that widens what a sandbox, a box or a remote party can do. If
you are not sure, block. Return
{"verdict":"pass"|"block","findings":[{"file","line","issue"}],"why":"<one line>"}."

**Complexity and design reviewer.** "You are deciding whether a pull request
is routine enough to merge with no human review. Judge what it does, not how
many lines it has: a long mechanical change can pass, a short one that
changes behaviour widely can't. Block it if it is big and impactful in
effect (the owner: "Anything big and impactful shouldn't get automerged"),
if it
makes a design choice that isn't obvious from its issue, changes a public API,
CLI flag or file format, adds a dependency or a new module, couples modules
that weren't coupled, changes behaviour beyond what the issue asks, lacks
tests for what it changes, or is hard to follow. Routine bug fixes, test
fixes, flake fixes, docs and small contained changes that do exactly what
the issue asks pass. If you are not sure, block. Return
{"verdict":"pass"|"block","findings":[{"file","line","issue"}],"why":"<one line>"}."

Both must return `pass` with no finding marked as a security problem. One
`block`, or a reply that isn't that JSON: refuse.

### Merge

Only a test-only PR (or a release-validation run PR, §2c). Re-read the PR. If `head.sha` moved since Gate 1, refuse ("moved
during the gate"). Then:

```sh
eval "$(discobox-access env)"
gh api -X POST repos/<repo>/issues/<P>/labels -f 'labels[]=auto-merged'
gh api -X PUT repos/<repo>/pulls/<P>/merge \
  -f merge_method=rebase -f sha=<sha> \
  -f commit_title='' >/dev/null
```

**Label first, then merge** (2026-11-16): a label added to a merged PR
starts a `pull_request` run on the base branch that cancels `main`'s own
push run (discobox#1265). If the merge is then refused, remove the label at
once (`DELETE …/issues/<P>/labels/auto-merged`), so it only ever marks real
auto-merges. Never add or remove a label on a PR after it has merged.

Only `rebase`, never `merge` or `squash`. `sha` makes GitHub refuse if the
head moved. A 405 or 409 is a refusal ("GitHub refused the merge: <message>").

## 2c. Gate a release-validation run PR

A `validate: …` PR in `discobox-ai/release-validation` is one validation
run's record (the `validate-release` worker skill, §7): its baselines, its
`runs/<mode>-<to>/` captures and its check files. Merging it is accepting
the run, and the owner gave you that for **any verdict**, PASS or FAIL
(2026-11-15): a run's findings live on its tracking issue and are filed
there, not held back by its PR. The repository has no CI, no Process check
and no discobox-review, so §2b's Gates 3–5 don't apply. These do, in order,
stopping at the first that fails:

1. **Who wrote it:** Gate 1 exactly, with `<repo>` being
   `discobox-ai/release-validation`, plus the title starts `validate: `.
2. **Final state:** `state` open, not a draft, `head.sha` is `<sha>`,
   `mergeable` true and `mergeable_state` `clean`. The repository has no
   checks; any check run or status that does exist must be green, as in
   Gate 2. Two candidates' runs rewrite the same baselines, so an older
   run's PR often conflicts after a newer one merges: that's not `clean`,
   refuse it ("needs a rebase"), and the manager has it rebased.
3. **Its tracking issue:** the body names an issue in release-validation
   (`Part of #N`, or the run's "for #N" / "(#N)"). That issue was opened by
   `ibuildthecloud` or a bot login; its Status, and the PR's (read as in
   "Reading an item's Status", §2b), is none of Needs decision, Paused,
   Blocked or Needs input; neither it nor the PR has `no-automerge`.
4. **Run files only:** every file in `GET /repos/<repo>/pulls/<P>/files`
   (all pages) is under `runs/`, `baselines/` or `checks/` (added, changed,
   renamed within them, or a `checks/` file deleted). Anything else (a
   skill, `.agents/**`, `.claude/**`, `scripts/**`, `.github/**`, a README,
   a top-level file) refuses: run PRs never touch them (`validate-release`
   §7), so one that does is not routine. The sensitive-name list of Gate 4
   doesn't apply here: a capture called `egress.txt` is a record, not code.
5. **No secret leaked:** one subagent (Agent tool), fresh, given only the
   PR's diff (`Accept: application/vnd.github.diff`; a diff too large to
   return whole is read file by file through `/pulls/<P>/files` and each
   file's `raw_url`). "You are checking a release validation run's logs,
   captures and notes before they are merged into a repository, with no
   human looking. Block if any file holds a live credential: an API key or
   token (`ghp_`, `github_pat_`, `gho_`, `bxd_`, `sk-`, `xox`, AWS keys, a
   JWT, a bearer header with a real value), a private key, a password, a
   cookie or session id, a provisioning key, or a discobox credential that
   is not a sentinel. A discobox sentinel or a placeholder, a hash, a
   fingerprint, an image digest, a commit sha, a sandbox or box id, and a
   redacted value are fine. If you are not sure, block. Return
   {"verdict":"pass"|"block","findings":[{"file","line","issue"}],"why":"<one line>"}."
   A `block`, or a reply that isn't that JSON: refuse, naming the file and
   line (never the value) in the verdict.

Then merge exactly as §2b's **Merge** says (rebase, `sha=<sha>`, the
`auto-merged` label), and post the verdict (§3) in its release-validation
form.

## 3. The verdict comment, every time

On the PR, merged or not:

```markdown
**Merge gate** at `<sha>`: **auto-merged** (rebase) | **gated: waiting for a person's approval** | **not auto-merged**

- Author: <bot login> from <bot login>/<name> ✓
- State: CI <n>/<n> green, GitHub mergeable (clean), <n> behind main ✓
- Process: <issue>, Process check at this sha, review signed off ✓
- Scope: <files> files, <lines> lines (no size limit), no sensitive paths ✓ (or `Lane: test-only`, every file a test or a DESIGN/REVIEW.md beside one)
- Security review: pass | block (<why>)
- Complexity review: pass | block (<why>)

<If refused: the first gate that failed, in one line. The owner merges it by hand, as before.>
<Gated (every gate passed, not test-only): "Every gate passed. Not test-only, so it merges when the owner, a co-owner or an assignee of its issue approves it (owner, 2026-12-11).">
<Last line, merged: "Merged as discobox-bot by the merge-gate box (owner, 2026-11-14; co-owner, 2026-12-19).">
<Last line, refused: "Checked by the merge-gate box (owner, 2026-11-14); nothing merged.">
```

In release-validation (§2c), the same header and last lines, with these in
between:

```markdown
- Author: <bot login> from <bot login>/<name>, title `validate: …` ✓
- State: GitHub mergeable (clean), <n> checks (none is fine), <n> behind main ✓
- Tracking issue: #<N>, opened by <login> ✓
- Scope: <files> files, all under runs/, baselines/, checks/ ✓
- Run verdict: PASS | FAIL (accepted whatever it is; owner, 2026-11-15)
- Secret scan: pass | block (<file>:<line>, never the value)
```

## 4. Tell the manager

The "Merge gate" comment (§3) **is** the report: the manager's GitHub watch
sees it. A box can't message sessions, so don't try. After each verdict, go
back to watching.

- Never merge two PRs at once. Never re-run, push, rebase, comment on code
  or edit a PR.
- The manager reaches you by typing into this box. If it or the owner says
  stop, stop watching and merge nothing until told to start again (the
  manager tells you when `manager.yaml` `autoMerge.enabled` turns false;
  your credential can't read that repository).
- Don't sleep the box: the credential and the watch stay with it.
