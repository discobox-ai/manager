# Roles

Each file here is a discobox **credential policy** (ADR 26-10-30-584 in
discobox-ai/discobox; schema `cli/credential-policy.schema.json`): the GitHub
routes one kind of box may use, with `owner` and `repo` filled in when it's
bound. The file name is the role's name. A worker is bound its role when the
manager launches it, so it never has to ask for GitHub, and nothing it does
can reach past the role.

A job skill names its role in its frontmatter, `metadata.discobox.role`,
and that's what the manager binds. The table below is a summary; the skills
are the source.

| Role | Bound to | Allows |
|---|---|---|
| `github-triage` | `triage-issue` and `community-review` workers, and the long-lived `pr-check` boxes, the per-PR `pr-review` boxes, and `validate-main-install` boxes | Read the repository and search issues; comment on issues; file issues |
| `github-deliver` | `deliver-issue`, `propose-adr`, `fix-ci`, `rebase-pr` and `validate-release` workers, and ad-hoc and prototype boxes (`submit`) | Triage's, plus git push and fetch on the bot's fork (`forkOwner`) and, while a former bot's PRs finish, its fork (`oldForkOwner`); open and edit its PR; reply to review; mark ready; file issues. No CI re-run: GitHub requires admin rights the bot doesn't have, so a worker re-runs by pushing again |
| `github-labels` | `migrate-labels` workers | Read; create and edit labels; set and remove labels on issues; comment (delegated for discobox-ai/manager only: elsewhere the bot has Triage, which can't create labels, so the owner creates them; owner, 2026-11-04) |
| (none) | `cut-release` boxes | Bound nothing: the box asks the owner for a credential that can create one tag (`POST git/tags`, `git/refs`), since the bot has Triage |
| (none) | `merge-track` boxes | Bound nothing: the box asks the owner for a credential that reaches one feature track branch's ref (`PATCH git/refs/heads/<branch>`, fast-forward only) and reads, for 30 days |
| (none) | `merge-gate`, `merge-queue` and `norm` boxes | Bound nothing: each asks the owner for the credential its skill names; the manager never approves it |
| `github-manager` | The manager itself, once per watched repository | Read; file, comment on, label, assign and close issues (assignees: owner, 2026-11-24); git fetch, never push (`git-upload-pack` only), for the dashboard's read-only checkouts (owner, 2026-12-03); two GraphQL mutations, `addProjectV2ItemById` and `updateProjectV2ItemFieldValue`, to set an item's Status in the Factory project (owner, 2026-12-16; Project Status, below). No PRs. Its re-run-failed-jobs route is refused: GitHub wants admin rights, and the bot has Triage |
| `github-push` | The manager itself, for discobox-ai/manager only | Git fetch and push |

No role allows a merge (there is no merge route), a workflow dispatch, or any
write to a repository other than the one it was bound for. What a route can't
narrow is said in the skills and held by branch protection: a git push can
name any branch, `PATCH …/pulls/*` can close a PR as well as edit it, and
GraphQL queries read every repository the token can see.

`github-deliver`'s routes include all of `github-triage`'s, and a
delegation is checked route by route, so delegating `github-deliver` alone
for a repository covers a triage worker there too. To stay within the
32-policy limit (below), `manager-request.json` delegates only
`github-deliver` for tour, x, vz, repostd, github-admin, disco, site and hooks.

## Project Status

Status moved from the `status/*` labels to the Status field of the org-wide
Factory project (owner, 2026-12-16; docs/labels.md, Status in the Factory
project). The factory sets it with two GraphQL mutations,
`addProjectV2ItemById` and `updateProjectV2ItemFieldValue`, in a route of
`github-manager.json`: a field route in each of its 13 policies, so
`manager-request.json` stays at 32.

A GraphQL route narrows the mutation's name, never its target. Both take
node IDs (a project, an item, a field), not a repository, so these routes
reach **any project the bot can write**, in any organization. That's why
the bot is a writer on the Factory project only, and must stay so: making
it a writer on another project gives the factory that project too.

No worker sets a Status (or a status label) itself: the manager sets them all, and the
one role with label writes, `github-labels` (`migrate-labels`), isn't
delegated (every repository is migrated). So no worker role gets the
mutations.

## Binding a worker at launch

From this repository's root (policy paths are read from the working
directory, and the server stores the resolved routes, not the file).
`$GH_SECRET` is the name of the GitHub secret the manager was delegated, read
from `discobox-access list -json` (`workers`, Launch): the owner chooses the
secret when approving, so it isn't always `github`.

```sh
discobox run -d --skills "$PWD/worker-skills" \
  --bind "$GH_SECRET:GH_TOKEN,policy=roles/github-deliver.json,owner=discobox-ai,repo=discobox,forkOwner=discobox-bot,oldForkOwner=ibuildthecloud-bot" \
  https://github.com/discobox-ai/discobox@main -p 'Deliver issue #432 in discobox-ai/discobox.'
```

**The bot's move** (owner, 2026-12-16): the bot account went from
`ibuildthecloud-bot` to `discobox-bot`. PRs opened before keep their heads
on `ibuildthecloud-bot/<repo>`, where `discobox-bot` is a collaborator, so
`github-deliver` takes a second fork, `oldForkOwner`: the git route and the
fork's read route name both. `scripts/factory launch` binds it from
`manager.yaml` `github.formerBots` (its first entry), and
`manager-request.json` delegates it as `ibuildthecloud-bot`, still 32
policies: it's an argument, not a policy. Once the old account's open PRs
have merged, drop `formerBots`, the `oldForkOwner` parameter and paths in
`github-deliver.json`, and the argument in `manager-request.json`, and ask
again. A launch binds `oldForkOwner` only while `formerBots` has an entry,
so the three change together.

A box the manager creates can be bound only what the manager was delegated,
so the manager's delegation (below) must cover every worker role in every
watched repository. Editing a file here changes no existing binding; it
reaches new boxes once it's pushed.

## The manager's own access

A box can give its workers only what it was delegated. The manager asks for
everything it needs in one request, `roles/manager-request.json`, sent from
this repository's root (ADR 26-11-02-022 in discobox-ai/discobox):

```sh
discobox-access request --json < roles/manager-request.json
```

- **Use part** (`policies`), in `GH_TOKEN`: `github-manager` for every
  repository in `manager.yaml`, and `github-push` for discobox-ai/manager.
- **Delegate part** (`delegate.policies`): every role a job skill names
  (`metadata.discobox.role`), for every repository in `manager.yaml`;
  `github-labels` only where the bot has Write.
- **At most 32 policies** across both parts (2026-11-25). The file is at
  32: a new repository means dropping a policy elsewhere.

**Always send the whole file, never a part of it** (owner, 2026-11-04;
discobox#630). The owner approves or denies each part on one screen, as a
replace: **an approved part replaces the manager's binding of that kind**,
so a repository or role left out is access lost. Never send a request for
only the route or repository that's new. Whenever a repository is added to
`manager.yaml`, or a skill's `discobox.role` changes, update this file in
the same commit and ask again.

## Security mirrors (owner, 2026-12-29)

The private security mirrors (`mirrorOf` in `manager.yaml`) have credentials
of their own. The ordinary `github-bot` secret stays unchanged, and neither
of these is ever folded into it. Each is a fine-grained token on discobox-bot,
scoped to only the repositories below.

| Secret, variable | Token's repositories | Request file | Parts |
|---|---|---|---|
| `github-security`, `GH_SECURITY_TOKEN` | The three mirrors (resource owner discobox-ai): contents, issues and pull requests, read and write; Actions and commit statuses read. No Workflows | `security-request.json` | Use: `github-manager` and `github-labels` for each mirror (issues, and the factory's label set). Delegate: `github-security-work` and `github-triage` for each mirror |
| `github-mirror-sync`, `GH_SYNC_TOKEN` | The three mirrors: contents and workflows, read and write | `mirror-sync-request.json` | Use only: `github-mirror-sync` for each mirror, the sync's push. Never delegated |
| `github-advisories`, `GH_ADVISORY_TOKEN` | discobox and vm: repository security advisories read, administration read | `advisories-request.json` | Use only: `github-advisories` for each. Never delegated |

One token serves the manager's sync and the workers (owner, 2026-12-29: one
normal credential is fine, trusting the agents to follow their
instructions). A mirror worker is bound
`github-security-work`, which pushes its branch to the mirror and opens a PR
into it. A git push can name any branch, so what keeps a worker off the
mirror's default branch is its skill (`worker-skills/security`), not a
route. `scripts/factory mirror-sync` moves that branch only by fast-forward
to the upstream, and reports a mirror that is ahead or diverged. It pushes
with its own credential, `github-mirror-sync`, the only one with Workflows
write (owner, 2026-12-30: "Do #1"), so an upstream workflow change syncs
too while no mirror worker can change a mirror's workflows.

The advisory reader stays with the manager. A report's details reach a
worker only through the mirror issue the manager files from it.

Ask for each with its whole request file, from this repository's root, the
same way as `manager-request.json`:

```sh
discobox-access request --json < roles/security-request.json
discobox-access request --json < roles/mirror-sync-request.json
discobox-access request --json < roles/advisories-request.json
```

## Slack (the manager only)

The factory's Slack app (start §5, Slack; owner, 2026-12-09) is two
secrets, each bound to the manager's box only, never delegated. The routes
are in the binding the manager asks for, not on the secret (owner,
2026-12-09: "I want them to be in the binding that you request"): the
secret itself allows `slack.com`, and the binding narrows it to the
policy.

| Policy | Secret, variable | Allows |
|---|---|---|
| `slack-factory-bot` | `slack-factory-bot`, `SLACK_BOT_TOKEN` | Post and edit its own messages, `auth.test`; read the history and threads of the conversations it's in |
| `slack-factory-app` | `slack-factory-app`, `SLACK_APP_TOKEN` | Open the Socket Mode connection, nothing else |

Ask for each with its whole request file, from this repository's root:

```sh
discobox-access request --json < roles/slack-bot-request.json
discobox-access request --json < roles/slack-app-request.json
```

**Provider keys to delegate** (owner, 2026-12-11: "so daytona, boxd, boat, or
archil. all of those are ok to approve"; "you update your roles and
request"). The heartbeat answers a discobox or vm worker's provider key
request with the manager's own delegable secret for that provider
(`factory/src/archil-keys.ts`). Archil's is `archil-2`; the others are asked
for here, delegate only, 30 days, each held to the provider's own hosts by
its policy (`daytona-key.json`, `boat-key.json`, `boxd-key.json`):

```sh
discobox-access request --json < roles/daytona-delegate-request.json
discobox-access request --json < roles/boat-delegate-request.json
discobox-access request --json < roles/boxd-delegate-request.json
```


A Slack API the factory starts using (an App Home `views.publish`, a canvas)
is a route added to the policy, pushed, and asked for again in the same way.
