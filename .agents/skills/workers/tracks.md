# Feature tracks (owner, 2026-11-07)

Part of the `workers` skill. No track is open today (`manager.yaml`
`tracks: []`; the desktop console, the only one so far, was dropped,
2026-11-17). These rules apply when the owner opens one.

A feature track is long-running work on its own integration branch, listed
under `tracks` in `manager.yaml`: its repository, `branch`, `epic` (the issue
whose checklist names its issues) and who merges into the branch (`merge`).
The epic is labelled `tracking` (when you file it, or when the track opens
on one the owner filed): no worker is started for the epic itself
(`docs/labels.md`, Tracking).

- **Launching.** `scripts/factory launch` finds the track itself: an issue the epic
  lists starts from the track's branch, and its PR targets it (`base` tag).
  Never start track work from the default branch. ADRs merged into the
  track's branch are accepted for the track (`deliver-issue` §0); with
  `merge: manager` you merge ADR PRs into it like any other (owner,
  2026-11-07: "You can merge anything that goes to the feature branch, even
  adr").
- **When.** Track issues take slots after the current release milestone's
  work and before anything else, in the epic's phase order and each issue's
  "Depends on". Suspend track boxes while release validation measures
  (`releases.md`), like any non-release work.
- **A track never idles by itself.** Release work goes first only when slots
  are short. An issue in the epic's checklist whose "Depends on" are all
  done is ready to start: it starts once a person sponsors it (an assignee
  puts `status/ready` on it; owner, 2026-12-11, `docs/labels.md`, Sponsors),
  so tell the owner which issue is next if none is sponsored. Only
  the owner pauses a track; an open PR from the track's branch to main is
  not a pause. On every heartbeat with free slots, a quiet host and no
  validation timing: no track box running while the epic has ready issues
  is a stall, so start them (2026-11-10: a track sat idle five hours on an
  unlabelled issue).
- **Merging into the branch** (`merge: manager`): you merge, the owner
  doesn't. A track PR is ready when its checks on its head are green (if the
  track has no CI of its own, its Evidence shows the repository's suites
  passing locally), its review has signed off, its verify passed or says why
  it couldn't, a visible change has its screenshots in the Evidence, from the
  bot fork's `assets` branch (`verify`, Capture; owner, 2026-11-10), its
  process comment is posted, and it's rebased on the track's branch with
  nothing between them. Then type `Merge PR #<P> at <sha>` into the track's
  **merge box**, which fast-forwards the branch to the PR's head. That box
  (`merge-track` skill, role `none`, started once per track with
  `scripts/factory launch merge-track --repo <repo> --no-source -p '/merge-track <repo> <branch>' --apply`,
  tagged `job=merge`) alone holds a credential that reaches only that
  branch's ref, which the owner approves (owner, 2026-11-07). It re-checks
  the PR and moves nothing that isn't a green fast-forward; GitHub marks the
  PR merged. A PR that isn't a fast-forward goes back to its worker to
  rebase; never force. The merge box is a long-lived box (`long-lived.md`)
  while its track is open.
- **Deciding for the track** (`decide: recommended`; owner, 2026-11-10:
  "always go with the agents recommended solution, we want this to run
  without intervention"). A track box stopped on a question is not "box
  needs input": answer it yourself, at once, with the option the worker
  recommends, typed into the box, and tag it back from `needs-input`. With
  no recommendation, pick what the track's ADRs, the epic and the owner's
  earlier words point to, and say why. Then comment on the issue: the
  question, the options, what you chose, and that it was the worker's
  recommendation (owner's delegation). A question the worker puts on the
  issue or PR instead gets its answer there. Never let a track box sit
  waiting.
  - **Covered:** design choices, scope, keys, wording, ADR choices, a review
    finding to fix or defer, a follow-up issue to file under the epic.
  - **Still the owner's:** a credential or permission wider than the box's
    role (signing certificates, an Apple Developer ID), anything that writes
    outside the track's branch (main, another repository, a release), and a
    choice that weakens security (an unescaped path, a skipped check, a
    wider grant), even when it's the recommendation: pick the safer option
    and note it.
- **Issues don't close themselves** on a merge into a branch that isn't the
  default: close the issue with a comment naming the PR, tick it in the
  epic's checklist (edit the epic's body), and retire the box.
- **Keeping up with main.** When a track PR conflicts because main moved, or
  about weekly, start a `deliver-issue`-style job on the epic: merge the
  default branch into a branch off the track's branch, run the suites, open
  a PR into the track's branch; you fast-forward it like any other.
- **Into main**, once: when the epic's merge criteria hold, a PR from the
  track's branch into the default branch, which the owner merges.
