# The dashboard

A web page for the owner: every open PR and every issue waiting on them, across
the repositories in `manager.yaml`, with each PR organised for a quick read and
the actions that move it on. It organises; it doesn't review.

The manager's box runs it as a discobox service
(`.discobox/services/30-dashboard.sh`) on port 4100, which the sandbox
forwards.

## What it shows

- **The index**, and the same list as a rail beside every page, in groups:
  ready for approval (not a draft, `status/in-review` on the PR or its issue,
  checks green, cleanly mergeable),
  needs your input (issues), open, snoozed, answered, externally blocked
  (`status/waiting-external`), approved. Within a group: merge score, then
  priority label, then newest. "Mine only" narrows both to what is assigned to
  the signed-in user.
- **What the PR review suggests**: when a `pr-review` box has reviewed the
  PR, the Changes list leads with a "suggested review" group of the files
  its review guide and findings name, each opening to its diff like any
  other group. The diff page leads with them too and dims the files it says
  need no look.
- **A PR report**: a typed summary (fix: broken/fix, feat: before/now, ADR:
  question/decision, …), a background paragraph, the merge score, the linked
  issue and the PR as cards with their timeline, and the diff as a drill-down:
  section (code, tests, docs, skills, CI and build), then file, then the
  file's whole diff with unchanged runs folded. An ADR PR shows the ADR as a reading view with
  notes in the margin.
- **Issues waiting on the owner** (`status/needs-decision`,
  `status/needs-input`, no linked PR), and the **decision round**: one card per
  issue, either 3–4 options with the recommended one first, or drafted
  replies, with notes. Sending posts a comment.
- **Pipeline** (`/pipeline`, linked from the index): every open issue and PR
  across the repositories, by the factory's status labels and, for a PR, the
  stage it's at (draft, conflicting, CI, Process check, Merge score, in
  review, approved). Tiles for what waits on the owner, what's blocked, in
  progress, waiting for a sponsor and without a status; issues by status per
  repository, PRs by stage, how long issues have sat in their status, what
  each blocked issue waits on, and every item in a table by status. Clicking
  a tile, a bar, a segment or a cell filters the tables to those items; the
  URL hash holds the filter, so a filtered view can be linked
  (`public/statusboard-filter.js`). "What to clear first" is the reverse
  blocking tree: roots block others and wait on nothing open, each with what
  it blocks nested under it and how many items clearing it frees, and a
  blocker that's already closed marked as a stale block.
  `pipeline/statusboard.ts` reads it with GraphQL into
  `<data>/statusboard.json`, at most every 10 minutes while the page is
  viewed (`app/statusboard.ts`).
- **Actions**: approve, reapprove, comment, snooze until it
  changes, mark hunks and files reviewed (keyed to their content).

## How it works

```mermaid
flowchart LR
  gh[(GitHub)] -->|probes, GraphQL| watch[app/watch.ts]
  watch --> sync[app/sync.ts]
  sync -->|collect, issues| pipe[pipeline/*.ts]
  pipe -->|REST, GraphQL, git| gh
  pipe --> data[(data dir)]
  view[page view] -->|analyse| ai[headless analysis]
  ai --> data
  data --> app[app/ pages]
  app --> browser
  browser -->|approve, comment, with the owner's token| gh
```

- **Watching** (`app/watch.ts`) is the image's `github-repo` monitor's
  approach, done in this process: `discobox-monitor` isn't used, because the
  manager's own `pop --follow` takes every instance's events (owner,
  2026-12-03). Each minute, per repository, two conditional probes
  (`issues?sort=updated&per_page=1`, `actions/runs?per_page=100`) sent with
  the last ETag; a 304 costs no rate limit, so a quiet repository costs
  nothing. Only when one changed: one GraphQL query for the open PRs (head,
  updatedAt, mergeable, checks rollup), whose fingerprints say which PRs to
  collect, and a search of what was updated since the last pass, for the
  issues PRs link. Below 500 REST calls left, the probes stop until the
  reset (a page opened still collects its own PR).
- **Sync** (`app/sync.ts`) runs the collects and the waiting-issue search,
  three jobs at a time; a PR is collected at most every two minutes, and a
  collect or analysis that fails waits 30 minutes before the same input is
  tried again. Nothing runs until the server starts watching, so importing
  the router (as the tests do) does no work.
- **Pipeline** (`pipeline/`): `collect.ts` reads one PR (reusing what can't
  have changed while the head hasn't moved: the bot's REST allowance is
  shared); `issues.ts` reads the waiting issues in one GraphQL search;
  `repo-cache.ts` keeps a blobless checkout of each repository's default
  branch, fetched at most every 30 minutes.
- **AI only on view**: `analyze.ts` gives the selected headless CLI the PR description,
  patches and, for Go, the changed declarations (`tools/sigdiff`).
  `analyze-issue.ts` supplies the issue and its thread. Decision and input
  cards also get bounded excerpts from tracked files named in the thread and
  from design docs and ADRs, when a checkout is available. The pipeline
  selects this context before invoking either CLI. Both run with tools, web
  search, MCP, and hooks disabled, from a temporary directory with a
  separate home and an allowlisted environment for inference. The GitHub
  credential stays with the dashboard's collection and checkout steps.
  Replies are checked against the shape the pages read (`pipeline/shape.ts`).
  Changing provider or model refreshes the corresponding analyses on view,
  as do changes to the PR head or the issue. A failed refresh keeps the
  previous result and uses the existing retry delay.
- **Pages** (`app/actions/`) are server-rendered Remix 3 components with
  plain scripts in `public/`; the Remix browser runtime is left out because
  its in-place navigation dropped those scripts. Pages poll `/changes` and
  swap the regions that changed, keeping what is open. Polling rather than an
  event stream: held streams used up the browser's six connections per host.
- **Issue and PR text is anyone's**, and the pages hold the owner's
  token: rendered markdown goes through an allowlist (`app/sanitize.ts`)
  that keeps only the classes and ids the renderers make, links added after
  it are escaped, and Mermaid runs from the pinned dependency in `strict`
  mode. The server answers only to `localhost` names (a rebinding page is
  refused) and refuses writes from other sites (`cop()`).
- **Writes go from the browser.** Signing in is GitHub's device flow, relayed
  by the server (`/auth/device`, `/auth/token`); the token stays in the
  browser, and approvals and comments go straight to api.github.com. The
  server holds no credential that can write. An approval is of the commit
  the owner opened the page at, or accepted since: when a live update brings
  new commits, the first click shows them and the second approves.

## Running it

```sh
pnpm install
pnpm --filter manager-dashboard run sigdiff   # optional: Go declarations for the AI
pnpm --filter manager-dashboard run start     # http://localhost:4100
```

It needs:

- **GitHub read access** to every repository in `manager.yaml` in `GH_TOKEN`
  (REST GET, GraphQL queries, and git fetch for the checkouts): the manager's
  `github-manager` role.
- **Codex** requires `codex` on the service path (verified with CLI
  0.174.0), with file-backed auth in `DASHBOARD_CODEX_HOME` or
  `OPENAI_API_KEY` in the service environment. Analysis ignores Codex user
  settings and refuses to start if the CLI lists any MCP servers. Use a
  dedicated signed-in Codex home if your interactive setup declares them.
- **Claude** requires `claude` on the service path (verified with CLI
  2.1.337) and `ANTHROPIC_API_KEY` in the service environment. Its bare
  headless mode uses API-key auth and does not load the interactive Claude
  login, session, or project settings. Claude model overrides must be full
  model IDs so the reported model can be checked against the selection.

The service reads the primary harness name from `/etc/discobox/sandbox.json`.
A `Codex`, `Claude`, or `Claude Code` harness selects the corresponding
provider, regardless of which CLIs are installed. If the metadata is
missing, unreadable, or names a custom harness, the default is Codex. Set
`DASHBOARD_ANALYSIS_PROVIDER=claude` or `=codex` on the service and restart it
to select explicitly in mixed, custom-harness, or standalone setups.
The dashboard keeps using the selection when authentication, quota, or
inference fails. Its usual retry delay applies.

The git fetch routes came with this dashboard: a running manager has them
only once it sends `roles/manager-request.json` again and the owner approves
it (`roles/README.md`, The manager's own access; `/start` does this). Until
then the checkouts fail, so decision cards are written from the thread
alone and ADR ids aren't linked.

| Variable | Default | |
|---|---|---|
| `PORT` | `4100` | |
| `DASHBOARD_DATA_DIR` | `$XDG_STATE_HOME/manager-dashboard` (`~/.local/state/…`) | Collected PRs, analyses, marks, checkouts. Outside the checkout: the manager launches workers only from a clean one, and this repository is public |
| `DASHBOARD_GITHUB_CLIENT_ID` | none (the service script sets it) | The OAuth app for sign-in; without it, signing in and so approving are off |
| `DASHBOARD_ANALYSIS_PROVIDER` | Discobox primary harness, otherwise `codex` | Set to `claude` or `codex` to override |
| `DASHBOARD_REPORT_MODEL` | Codex `gpt-6.2-sol`, Claude `claude-sonnet-5-5` | PR reports and issue summaries |
| `DASHBOARD_CARD_MODEL` | Codex `gpt-6.2-astra`, Claude `claude-opus-5-5` | Decision and input cards; a card written by another model is redone on view |
| `DASHBOARD_CODEX_HOME` | `~/.codex` | Codex auth and runtime state directory |
| `DASHBOARD_POLL_SECONDS` | `60` | How often each repository is probed |
| `DASHBOARD_ALLOWED_HOSTS` | none | Host names besides `localhost` the server answers to, for a forward under another name |
| `DASHBOARD_MANAGER_YAML` | `../manager.yaml` | |

`pnpm run ci` at the repository root checks and tests it with the factory.

## Status from the Factory project

The dashboard reads status from the `status/*` labels only. That holds while
`manager.yaml` `github.project` is off or in dual write (labels are the
truth then; `docs/labels.md`, Status in the Factory project). Before
`statusSource: project`, these need to read the project's Status instead,
through `factory/src/status.ts` (`statusesOf`, `statusView`), with the
project's items asked for as `factory/src/github.ts` `projectFields` does:

- `pipeline/issues.ts`: the issue search filters by
  `label:status/needs-decision,status/needs-input,status/waiting-external`.
  A search can't filter by a project field, so it becomes a read of the
  project's items with those Statuses, or of every open issue.
- `pipeline/statusboard.ts` and `app/statusboard.ts` (`statusOf`,
  `statusSince`): the board's columns and how long each issue has been in
  one, from labels and label events; the project gives the Status and its
  `ProjectV2ItemStatusChangedEvent`s.
- `pipeline/issues.graphql`, `pipeline/analyze-issue.ts`: the issue page's
  labels and the waiting-on-you prompt.
- `app/data.ts` (in review, waiting external, blocked or paused, waiting on
  you) and `app/actions/report-page.tsx`: from the PR's and its issue's
  labels, which `app/watch.ts`'s probes and the collect fill in.

## Known gaps

- One shared set of reviewed marks and snoozes, not one per person; neither
  is ever pruned.
- A big PR's prompt carries every patch (each cut at 600 lines) with no
  overall budget.
- A collect that fails is retried after 30 minutes and isn't shown on the
  page: the PR is just missing until then.
- The declaration diff is Go only and per file: a declaration moved between
  files, or renamed, reaches the AI as removed and added.
- An ADR quote that spans two markdown blocks gets no note.
- GitHub's Event Streams (in preview) could push changes to the PRs on
  screen, sooner than the minute's probe. It covers one PR per
  subscription, 100 per token, with no labels, comments or new PRs, so it
  could only add to the probes, not replace them.
