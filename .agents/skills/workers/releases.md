# Releases

Part of the `workers` skill: cutting, validating and publishing a release,
the release status issue, and the hourly check that main builds install.

## Cutting a release

A release is cut in three steps (owner, 2026-11-05), after a guest step
when discobox's pool VM guest is stale (step 0). Only the owner starts one
("cut v0.19.0-rc.4", "kick off an rc"), and that covers step 0 too: no
separate ask.

0. **Guest images first** (discobox only; owner, 2026-12-01: "if they are
   stale tag and then bump after release, bake this into the existing
   tag/cut release flow"). Before step 1, run the `cut-release` skill's
   guest check (its §1) against the commit you'd tag; a step-1 box that
   goes `blocked` with `guest stale:` sends you here too. Current: go to
   step 1. Stale:
   1. **Tag the guest.** A `cut-release` box as in step 1, with the next
      tag of each stale line before the sha:
      `-p '/cut-release discobox-ai/discobox vm/v<n> vm-kernel/v<m> <full sha>'`
      (only the stale ones). The owner approves its credential, as in
      step 1; retire it when `ready`.
   2. **Watch them publish.** The tags start the "VM image" and "VM
      kernel" workflows; each tag run prints the published digest. A
      failed run is main CI failing (`docs/gates.md`); a re-tag is a new
      `<n>`.
   3. **Bump the pins.** File one discobox issue, "Pin the pool VM guest
      to vm/v<n> and vm-kernel/v<m>" (`type/chore`, `priority/critical`,
      Status `Ready`, in the release's milestone): `## Today` names the old
      pins (`server/providers/guestimage/image.go`'s `DefaultVMImage`,
      `libkrun.DefaultKernelImage`) and the new digests from the runs;
      `## Done when` is the pins at the new digests, with CI green. It's a
      blocker, so `scripts/factory launch next --apply` takes it first. Its
      PR merges as any bot PR does (the merge gate, or the owner).
   4. **Then step 1**, on the new head of the default branch once its CI
      is green.

   Put each of these in the release status issue's Next as it happens.

1. **A tag box.** Pick the tag (the next `-rc.<n>` after the newest of that
   version in `gh release list`, or the version the owner names) and the
   commit (the default branch's head with CI green; else the newest green
   one, and say which). Start an empty box with the `cut-release` skill and
   no credential:

   ```sh
   scripts/factory launch cut-release --repo discobox-ai/discobox --no-source \
     -p '/cut-release discobox-ai/discobox <tag> <full sha>' --apply
   ```

   It asks the owner for a credential that can create tags: the bot
   can't (Triage). **Never approve it yourself**, and never ask for tag
   rights for your own credential. Tell `manager-chat`, which tells the
   owner in one line: "Approve the tag credential for discobox:///<id>".
   The box tags, goes `ready` and powers off;
   retire it then. It does nothing else.
2. **Watch the release.** The tag starts the Release workflow, which
   publishes a prerelease. Watch for `gh release view <tag>` to exist, with
   its assets. The workflow failing
   is main CI failing (`docs/gates.md`): file it and start a `fix-ci`
   worker; a re-cut needs a new tag, which is the owner's call.
3. **Validate it** (below): from the newest stable release (`gh release
   list`, `Latest`) to the tag, and a fresh install of the tag.

Promoting the prerelease to a release is the owner's, after validation.

## Release validation boxes

To validate a release (owner, 2026-11-03), open a tracking issue in
**discobox-ai/release-validation** ("<from> → <to>", labelled `tracking`), then start two
**empty** boxes with the `validate-release` skill and its role
(`github-deliver` on release-validation). Each clones the repository itself
(this box's credential has no git route to it) and opens one PR there:

```sh
discobox run -d -H "$HARNESS" --skills "$PWD/worker-skills" \
  --bind "$GH_SECRET:GH_TOKEN,policy=roles/github-deliver.json,owner=discobox-ai,repo=release-validation,forkOwner=$FORK${OLDFORK:+,oldForkOwner=$OLDFORK}" \
  --no-source -p '/validate-release upgrade <from> <to>'      # and a second box: '/validate-release fresh <to>'
discobox tag <id> repo=discobox-ai/release-validation issue=<N> job=validate fork=$FORK base=main
```

**Quiet the host first** (owner, 2026-11-07): validation measures startup
time, and load skews it. Before launching, suspend every worker that isn't
on the release's milestone (disk-heavy boxes, such as nested builds and
image loads, count even when the CPU is quiet), and start no new box on
this host until both have posted their timing (overflow-pool launches carry
on). Launch when `uptime`'s 1-minute load is
below `nproc` and `/proc/pressure/io` `some avg10` is below 10%, and give
both figures in the tracking issue.

Each box opens a run PR (new baseline, check files, notes to fold) and posts
one report on the issue. When both have reported, post **the release's
timing report** on the tracking issue and give it to the owner: one table,
both modes' cold and warm T3 totals against the baseline with the change in
%, any run over 25% named as a finding (owner, 2026-11-05). Findings come as
"Issue to file" comments for discobox-ai/discobox: file them there. Merging
a run PR (the merge gate does, `long-lived.md`) accepts the run.

- **Two run PRs of one candidate** touch disjoint files (`validate-release`
  §7) and merge in either order.
- **Run PRs of different candidates** both rewrite
  `baselines/*-<mode>.md`; the newest candidate's baselines win. When an
  older candidate's run PR conflicts with a newer one already merged, start
  a `rebase-pr` worker on it: keep main's baselines, keep this PR's own
  `runs/<mode>-<to>/` and check files.
- **After both are merged**, if either left a `runs/<mode>-<to>/notes.md` or
  the two added duplicate `checks/` files, start one `deliver-issue` worker
  on release-validation to fold them: notes into the notes skill, duplicate
  checks into one file. One PR, after the runs, so nothing races it.
- **Archive a validation box as soon as its report is posted and its run PR
  pushed.** It holds nested pools, images and VM disks and can grow by tens
  of GiB in minutes; suspending it saves no disk. A later rebase or fix to
  its run PR goes to a `rebase-pr` worker.

## Release docs, after a stable tag (owner, 2026-11-07)

When a **stable** release is tagged (`vX.Y.Z`, no `-rc`), its docs go to
discobox.ai. Prereleases never do. The installer needs nothing: the Release
workflow uploads it, and discobox.ai serves the newest stable one. The docs
follow discobox-ai/site's ADR 0001 (Astro): one snapshot per minor line
under `/docs/vX.Y/`, imported from discobox-ai/discobox at the tag.

Site's base is `main` (`manager.yaml`): the old `preview` branch was folded
into it (site#46), `main` is the preview deploy, and production is the
`prod` ref, which a box moves to a commit on `main` (site#48). Two steps,
each an issue in discobox-ai/site (`github`, Filing):

1. **Import** ("Publish the vX.Y docs from vX.Y.Z"), a `deliver-issue`
   worker: run site's `scripts/import-docs.mjs` at the tag's full commit
   (never a branch), so the manifest records the tag and SHA; make vX.Y the
   current line in the versions manifest (a patch release refreshes its
   line's snapshot and changes nothing else); build and run the docs checks;
   open the PR into `main`. Evidence, once merged: the pages on the preview
   deploy, `/docs/` redirecting to `/docs/vX.Y/`, and each page's version
   matching the tag. The owner reviews and merges it (site PRs are theirs).
2. **Publish** ("Release vX.Y.Z to discobox.ai"), once the import is on
   `main`: move `prod` to that commit, as site's own deploying docs say
   (site#48). The box asks the owner for a credential that moves `prod`
   only; never approve it yourself. Then check https://discobox.ai/docs/
   serves the new line and say so on the release status issue.

Both go in the release status issue's Next (below), and that issue closes
only after step 2 is done and checked.

## The release status issue

Each release has one issue in discobox-ai/discobox, titled `v<X.Y> release
status`, in that release's milestone, labelled `type/chore` and
`tracking`, with Status `In progress` (owner, 2026-11-07; v0.19's is
discobox#826; `tracking`: no worker is started for it, 2026-11-30). **Its
body is the status**: you rewrite the whole body whenever the release's
state changes (a candidate cut, a validation verdict, a blocker filed or
closed, the owner's next move), with
`gh api -X PATCH repos/discobox-ai/discobox/issues/<N> --input <json>`
(`{"body": ...}`). Never post status as comments, and keep the first line
`**Status: <one phrase>** (updated <date> by the manager)`.

Sections, in order: Next (numbered, each owner step marked **Owner**),
Milestone (counts, not counting this issue; what's in flight), Candidates
(one row per rc: commit, tracking issue, result), Startup latency (the
latest timing table), Known and accepted, Since the last candidate (what
main has that it doesn't). Write issue numbers in full outside discobox's
own (`discobox-ai/release-validation#19`).

Open the next release's issue when its milestone gets its first issue; close
this one when the release is tagged **and its docs are live on discobox.ai**
(Release docs, above), with the final status as its body.
Don't triage it or start a worker for it.

## Main builds install, checked hourly (owner, 2026-11-18)

"We should test the install of main release hourly if anything has changed.
Just that they install."

- **Schedule:** a CronCreate job every hour (prompt: "main-install: is there
  a main build we haven't checked?"), created at start (`start-loop` §5) and
  kept.
- **Each run:** read the newest release in discobox-ai/discobox-main
  (`curl -fsS https://api.github.com/repos/discobox-ai/discobox-main/releases/latest | jq -r .tag_name`;
  it's public, and the manager's GH_TOKEN has no route to it). If it equals
  the tag in `~/.local/state/discobox-manager/main-install-last`, do
  nothing. Otherwise launch one box, tagged `job=main-install`:
  `scripts/factory launch validate-main-install --repo discobox-ai/discobox
  --no-source --ignore-load -p '/validate-main-install <tag>' --apply`.
  It's small and short, so it takes a slot ahead of delivery work, and it
  launches during a load pause (unless disk is below `disk.minFreeGiB`): it
  waits idle, adding no load, until the host's 1-minute load is below its
  CPU count, and reruns a failure seen under load once on a quiet host
  (owner, 2026-11-20; `validate-main-install` §0). Never run two at once: if
  one is still running, wait for the next hour.
- **When it's done:**
  - `main install OK` on its screen: write the tag to `main-install-last`
    and archive the box.
  - `main install SKIPPED` (the host never quieted in 3 hours): write
    nothing, so the next hour tries again.
  - A failure is the issue it filed: triage it like any bug (priority high
    when main can't install at all), write the tag to `main-install-last`,
    and tell `manager-chat` in one line.
  - Neither a pass nor an issue: check the box by hand before the next run.
