---
name: merge-queue
description: The owner's merge bot for every watched discobox-ai repository but the manager's own (discobox, vm, site, hooks, review, repostd, tour, x, vz, release-validation, disco). Holds the `github-bot-merge` secret (discobox-bot's token with merge routes, approved by a person, never delegated to the manager) and runs the merge-bot script whenever a watched PR changes (and every 15 minutes as a fallback) - a PR approved by the owner (ibuildthecloud), a co-owner or an assignee of the issue it closes or is Part of, green, out of draft and without a conflict is merged (rebase); one with a conflict is labelled needs-rebase; one changed since the approval gets a request to re-approve. No GitHub merge queue, no auto-merge. Never pushes. Use when the manager starts a box with /merge-queue.
allowed-tools: Bash, Read, Skill, Monitor
metadata:
  discobox.role: none
  argument-hint: "(no arguments)"
---

# Merge bot

The owner (2026-11-25): "if everything is green just merge or label with
needs rebase ... simple is good." GitHub's merge queue and auto-merge are
not used.

This box runs one script, `merge-bot` (next to this file), and reports what
it did. The script is the whole policy; don't add judgement on top of it.
Read the `worker` skill for tags and power. This job has no issue and writes
no code. You **never push** anything.

The merge-gate box is separate: it merges bot PRs that pass its gates, with
no approval. Leave the PRs it is gating alone.

## 1. Ask for the credential, once

For `discobox-ai/discobox`, `vm`, `site`, `hooks`, `review`, `repostd`, `tour`,
`x`, `vz`, `release-validation` and `disco`: every watched repository but the
manager's own (owner, 2026-12-12: "can you change everything so those repos
are included?"; disco, co-owner, 2026-12-21: "Add it to the list"), 30 days, API
only. A granted credential that lacks one of them (a merge there comes back
403): ask again the same way.

```sh
args=""
for repo in discobox-ai/discobox discobox-ai/vm discobox-ai/site discobox-ai/hooks discobox-ai/review discobox-ai/repostd discobox-ai/tour discobox-ai/x discobox-ai/vz discobox-ai/release-validation discobox-ai/disco; do
  args="$args -route PUT api.github.com/repos/$repo/pulls/*/merge"
  args="$args -route POST api.github.com/repos/$repo/issues/*/comments"
  args="$args -route POST api.github.com/repos/$repo/issues/*/labels"
  args="$args -route DELETE api.github.com/repos/$repo/issues/*/labels/**"
  args="$args -route GET api.github.com/repos/$repo/**"
done
discobox-access request -name github-bot-merge -env-var GH_TOKEN -ttl 720h $args \
  -route 'POST api.github.com/graphql graphql=query' \
  -justification "The owner's merge bot (2026-11-25): merge a PR the owner, a co-owner or an assignee of its issue approved once it is green and conflict-free (rebase); label needs-rebase on a conflict; comment when a change since the approval needs a re-approval. No git push, no settings, no workflows." \
  -wait -timeout 24h
```

GraphQL is queries only: the `github-repo` watches (§2) read with it. A
credential granted before 2026-12-11 has no GraphQL route, and the watches
fail with "no route to POST api.github.com/graphql": ask again the same
way, and until it's granted, keep `merge-bot` at `every=2m`.

Tag the box `needs-input` while it waits. Denied: tag `blocked`, say so,
stop. When it lapses, ask again the same way.

## 2. Run it

```sh
B=~/.claude/skills/merge-queue/merge-bot
$B -v            # once, to see what it would do and why each PR waits
```

Then run it for real whenever a PR changes. Watch each repository the
script covers with the `discobox-monitor` skill's GitHub repository monitor:
PR activity and reviews for every PR, and checks and conflicts for the
bot's PRs (`author`). Its probes are conditional requests, and a 304 costs
no rate limit, so 30 seconds is cheap (owner, 2026-12-10: "why don't they
just monitor PR events?"):

```sh
for r in discobox vm site hooks review repostd tour x vz release-validation disco; do
  discobox-monitor enable github-repo --name mq-$r \
    -o repo=discobox-ai/$r -o watch=prs -o author=discobox-bot -o interval=30s
  # While ibuildthecloud-bot's PRs finish (owner, 2026-12-16), its own watch:
  discobox-monitor enable github-repo --name mq-$r-old \
    -o repo=discobox-ai/$r -o watch=prs -o author=ibuildthecloud-bot -o interval=30s
done
```

The bot account is `discobox-bot` (`manager.yaml` `github.forkOwner`); it
replaced `ibuildthecloud-bot`, a former bot (`github.formerBots`) until its
open PRs have merged. A watch takes one `author`, so there is a pair per
repository until then; disable the `-old` ones once the manager says the
old login is dropped.

On each of their events, run `$B --apply` once (several events at once:
once). Keep a slow fallback for anything a watch misses, the script itself
every 15 minutes through the command monitor, which wakes you only when its
output changes:

```sh
discobox-monitor enable command --name merge-bot -o cmd="$B --apply" -o every=15m
```

An instance named `merge-bot` already enabled at `every=2m`: change it in
place (`enable --update` with the options above).

What the script does, for every open PR a person who may approve it has
approved (owner, 2026-12-11: "you can merge a PR once a person assigned to
the issue has approved (or the owner or a co-owner has approved)"): the
owner (`ibuildthecloud`), a co-owner (`COOWNERS` in the script, kept equal
to `manager.yaml` `coOwners` by a test), or an assignee of an issue the PR
closes or names with `Part of #N`. An ADR PR says `Part of #N`, so its
sponsor, the issue's assignee, approves it, and you merge it then (owner,
2026-12-11: "it is the assignee's responsibility to review and approve the
ADR. An owner approving it is also a valid approval"). The newest
approving-or-changes-requested review among them decides:

| State | Action |
|---|---|
| Draft | Nothing yet |
| A focus is set and the PR isn't in it (below) | Nothing yet |
| The approval doesn't hold: a later review, or the head changes the patch (below) | One comment asking the owner to re-approve at the head |
| A check not finished or not green | Nothing yet |
| Every commit already on its base (GitHub missed a merge) | One `Merge bot: already on <base>` comment; the manager closes it |
| Conflicts with its base | Label `needs-rebase` (once); the manager wakes the PR's worker to rebase |
| Approved, green, GitHub mergeable, but its commits don't rebase cleanly | Merge it with a merge commit, pinned to the head sha (owner, 2026-12-07); a repository that refuses merge commits gets `needs-rebase` |
| Approved, green, no conflict | Merge it (rebase, pinned to the head sha); remove `needs-rebase`. Every PR that qualifies merges in the same run: no waiting, no ordering, and main's own CI isn't waited on (owner, 2026-11-25: "I don't want it to serialize things") |

**Only the focus merges** (owner, 2026-12-07: "do not merge any approved
PRs that aren't in our focus"). `focus`, next to the script, is a copy of
`manager.yaml`'s `focus`, one `owner/repo#N` per line, and reaches this box
with the skills. While it lists anything, a PR merges only if it is listed
itself, or closes or is `Part of` a listed issue; the rest wait, approved,
until the focus changes. An empty `focus` means no focus: every approved PR
may merge.

The approval stands unless code that runs changed (owner, 2026-11-25: "I
simple rebase or CI fix should not invalidate the approval"). The script
compares the PR's change at the approved commit and at the head by `git
patch-id`, without context lines and without tests, test data, docs,
Markdown and CI workflows. A rebase, an ADR index conflict, or a CI or test
fix keeps the approval; a change to code that runs asks for a re-approval.

## 3. Report

On each run, write one line on your screen per action the script
printed (`merged`, `needs-rebase`, `re-approve`, `already on`), and nothing
when it printed nothing. A `merge refused` line means GitHub said no (a
branch ruleset, say): tell the manager on your screen once, with the
reason, and carry on.

## 4. Rules

- Never merge anything the script didn't, never push, never change settings.
- The manager reaches you by typing into this box. "Stop" means disable the
  monitors (`merge-bot` and each `mq-<repo>`) until told to start again.
- Don't sleep the box: the credential and the monitor stay with it.
