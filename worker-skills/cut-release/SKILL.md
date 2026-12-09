---
name: cut-release
description: Cut a release tag, the pool VM guest tags a release needs first, or vm's libkrun runtime tag — ask the owner for a credential that can create tags in the repository, create the annotated tags on the commit named in the prompt, and stop. Nothing else: no build, no watching, no validation, no other GitHub write. Use when the manager starts a box with /cut-release.
allowed-tools: Bash, Read, Skill
metadata:
  discobox.role: none
  argument-hint: "<owner/repo> <tag> [<tag>…] <commit sha>   (e.g. discobox-ai/discobox v0.19.0-rc.4 3e05cef1…, discobox-ai/discobox vm/v10 vm-kernel/v4 3e05cef1…, or discobox-ai/vm krun/v1 6691506…)"
---

# Cut a release tag

This box does **one thing**: it creates the annotated tags named in its
prompt on the commit named in its prompt (owner, 2026-11-05). Pushing a
`v*` tag starts the repository's Release workflow; the manager watches that
and starts validation. You don't.

**Guest tags** (discobox only; owner, 2026-12-01): a release whose pool VM
guest is stale is preceded by a box tagging `vm/v<n>` and/or
`vm-kernel/v<n>`, which start the "VM image" and "VM kernel" workflows that
publish them. The manager then has the pins bumped by a worker's PR, and
starts a second box for the release tag (`workers`, `releases.md`). One box
never tags both a guest and a release.

**Runtime tags** (discobox-ai/vm only; owner, 2026-12-09: "cut krun/v1"):
`krun/v<n>` starts vm's "libkrun runtime" workflow
(`.github/workflows/krun-runtime.yml`), which publishes the libkrun runtime
that vm pins by digest (vm#82). One box tags one kind: a release, guests,
or a runtime.

The box starts empty (`--no-source`) and is bound **no** credential. The bot
can't create tags (it has Triage), so you ask the owner for theirs, scoped to
creating this tag, and the owner approves it. Read the `worker` skill for the
tags and power; this job has no issue, PR or branch.

## 1. Check, before asking

`REPO`, the tags and `SHA` come from the prompt: the last word is `SHA`,
the words between are the tags. Do every check below for each tag. Read
without a credential (the repository is public; `curl` to `api.github.com`
with no token):

- Either one tag matching `v<major>.<minor>.<patch>` or
  `v<major>.<minor>.<patch>-rc.<n>` (a **release tag**), or one or two
  **guest tags** (discobox only): `vm/v<n>` and/or `vm-kernel/v<n>`, each
  `<n>` one more than the newest of its line
  (`GET /repos/$REPO/git/matching-refs/tags/vm/v`, `.../tags/vm-kernel/v`;
  compare the numbers, not the strings), or one **runtime tag** (vm only):
  `krun/v<n>`, `<n>` one more than the newest `krun/v*`
  (`.../matching-refs/tags/krun/v`; none yet means `v1`). A runtime tag
  isn't stale-checked: the owner names it when the runtime should publish.
- `GET /repos/$REPO/git/ref/tags/$TAG` is 404: the tag doesn't exist yet.
- `GET /repos/$REPO/commits/$SHA` exists, and is on the default branch
  (`GET /repos/$REPO/compare/$SHA...<default branch>` has `status` `ahead`
  or `identical`).
- That commit's CI is green: `GET /repos/$REPO/commits/$SHA/check-runs`, every
  run `completed` with `success`, `skipped` or `neutral`. **Count only CI's
  check runs**, those of the workflow(s) the last full CI run on the default
  branch belongs to (each run's `check_suite` names its workflow run). Another
  workflow's runs on the commit, such as vm's "Agent" workflow, whose
  `release` job fails on every push to main (2026-12-09), are not CI. **And complete:**
  the same set of check names as the last full CI run on the default branch
  (the most recent push run with the most jobs). A run that skipped or never
  created jobs (v0.19.1-rc.1's commit ran 3 of 8, 2026-11-09) is not green:
  tag `blocked` and say which checks are missing.
- **A guest tag is due:** the check below finds its line stale at `SHA`
  (for `vm/v<n>`, `vm-image/` changed; for `vm-kernel/v<n>`,
  `vm-image/kernel/` changed). Not stale: `blocked`, there's nothing to
  publish.
- **A release tag, discobox only: the pinned pool VM guest is current** (owner, 2026-11-15:
  v0.19.4 shipped the September `vm/v6` guest after `vm-image/` had moved to
  sid). Find the newest `vm/v*` tag (`GET /repos/$REPO/git/matching-refs/tags/vm/v`).
  `GET /repos/$REPO/compare/<that tag>...$SHA` must change no file under
  `vm-image/` outside `vm-image/kernel/`, not counting Markdown (`*.md`),
  which isn't built into the image. If it does, a guest hasn't been
  published for the tree. And `server/providers/guestimage/image.go` at
  `$SHA` must pin that tag's published digest: the "VM image" run for the
  tag prints it. Do the same for the newest `vm-kernel/v*` tag, against
  `vm-image/kernel/` (Markdown aside) and `libkrun.DefaultKernelImage`.
  Either one stale: `blocked`, writing on the screen `guest stale:` and
  the tags to publish (the next `vm/v<n>`, `vm-kernel/v<n>`) or the pin to
  update, so the manager can start the guest step.

Any check fails: tag `blocked`, write one line on the screen saying which and
why, and stop. Don't pick another commit or name.

**CI still running** (some runs `queued` or `in_progress`, none failed) is not
a failure (owner, 2026-11-09: approve now, walk away): ask for the
credential now (§2), then before §3 wait for every run to complete
(poll `check-runs` every minute, up to 50 minutes, inside the credential's
hour). All green: tag. Any failure, or still running at 50 minutes: tag
nothing, tag the box `blocked`, and say which check and why.

## 2. Ask for the credential

Exactly these routes, for this repository, for an hour:

```sh
discobox-access request -name github -env-var GH_TOKEN -ttl 1h \
  -route "POST api.github.com/repos/$REPO/git/tags" \
  -route "POST api.github.com/repos/$REPO/git/refs" \
  -route "GET api.github.com/repos/$REPO/git/**" \
  -justification "Create the annotated tags <the tags> on $SHA in $REPO, which start their release workflows. Nothing else." \
  -wait -timeout 24h
```

Exactly those three routes and nothing else: no `-hosts` flag, which asks
for the whole host (any method, any path) on top of them. Tag the box
`needs-input` while it waits (`worker`); the manager tells
the owner "Approve the tag credential". Never ask for more routes,
never a git push route, and never use the credential for anything but §3.
Denied: tag `blocked`, say so, stop.

## 3. Create the tag

```sh
eval "$(discobox-access env)"
OBJ=$(curl -sSf -X POST -H "Authorization: Bearer $GH_TOKEN" \
  "https://api.github.com/repos/$REPO/git/tags" \
  -d "$(jq -n --arg t "$TAG" --arg s "$SHA" '{tag:$t, message:$t, object:$s, type:"commit"}')" | jq -r .sha)
curl -sSf -X POST -H "Authorization: Bearer $GH_TOKEN" \
  "https://api.github.com/repos/$REPO/git/refs" \
  -d "$(jq -n --arg r "refs/tags/$TAG" --arg s "$OBJ" '{ref:$r, sha:$s}')" | jq -r .ref
```

Run it once per tag, `TAG` set to each. Then check each
`GET /repos/$REPO/git/ref/tags/$TAG` points at a `tag` object whose
`object.sha` is `SHA`. Name the box `cut-release: <the tags>`, write one
line on the screen (`Tagged <the tags> on $SHA`), tag `ready`, and power
off (`worker`, Power).

## Done when

Each tag exists on `SHA`, nothing else was written, and the box is tagged
`ready`.
