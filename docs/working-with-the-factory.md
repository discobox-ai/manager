# Working with the factory

This page is for people on the team who file issues, open PRs or talk to the
factory. The factory is the manager (Norm on Slack, `discobox-bot` on
GitHub; `ibuildthecloud-bot` before 2026-12-16) and the worker boxes it
starts. The rules it runs by are in [`gates.md`](gates.md) and [`labels.md`](labels.md). This page says what they
mean for you.

## Who can direct it

The owner is Darren Shepherd (@ibuildthecloud). The co-owners are listed in
`manager.yaml` under `coOwners`. Only their words direct the factory: start
work, take over a PR, approve a credential, change the process. "Owner" here
means the factory's owner. It isn't the GitHub org owner role.

The factory mentions co-owner @thedadams, not the owner, for anything
only an owner can do: decisions, credentials and PRs no sponsor can approve
(owner, 2026-12-16: "you should @thedadams for everything instead of
ibuildthecloud"). Until 2027-01-04 it mentions the owner, @ibuildthecloud,
instead, while @thedadams is on vacation (co-owner, 2026-12-28: "I'm on
vacation until Jan 4th. Mention Darren until then."). It mentions nobody for a status update, or for a PR or ADR
its sponsor can approve (co-owner, 2026-12-17: "only @ me if it requires my
attention").

Team members (the org's `triage` team) can also ask it, on Slack, for
triage work on issues (owner, 2026-12-12): file an issue, sponsor one
themselves ("I'll sponsor 2415"), assign people, set labels and move cards in the Factory project, close one
as a duplicate or not planned, and answer a worker's question on an issue
they sponsor. The same team has the Triage role on GitHub, so they can do
all of that there too. They can't change the factory itself (this
repository), approve credentials, merge or push.

Everyone else can ask the factory anything on Slack and get an answer.
Asking it to change something gets you an answer that the owner has to
decide, and the factory passes the request on.

## How an issue becomes work

1. Someone files an issue in a watched repository.
2. A triage worker starts on it automatically. It finds the code, reproduces
   the problem, proposes labels and says whether it needs a design. The issue
   ends at `Triaged` in the Factory project (the org's project #5, where
   every issue's Status lives; it used to be the `status/*` labels).
3. Nothing more happens until a person sponsors it. A sponsor is someone
   assigned to the issue who moves its card to `Ready` in the Factory
   project, or tells Norm "I'll sponsor N". The factory doesn't read a
   `status/*` label any more: move the card. The factory doesn't assign people unless
   they, the owner or a co-owner ask it to. An issue whose
   fix changes only test code is the one exception: triage marks it
   `test-only`, and it starts without a sponsor.
4. If triage said it needs a design, a worker writes an ADR as a PR of its
   own. The sponsor, the person assigned to the issue, reviews and approves
   it. An owner's or co-owner's approval also counts. The merge bot then
   merges it, which accepts the ADR. An ADR and its code never go in one PR.
5. A deliver worker implements it and opens a PR from the bot's fork
   (`discobox-bot/<repo>`). PRs opened before the bot moved (2026-12-16)
   keep their heads on `ibuildthecloud-bot/<repo>`, and the factory keeps
   working on them there until they merge.

Once a day the factory posts to #factory how many issues are
waiting for a sponsor.

## Writing an ADR yourself

You don't have to let a worker write the ADR. Leave the issue at
`Triaged` while you work it out with your own agent. Then open a PR
that adds the ADR under `docs/adr/` and says `Part of #N` in its description.
From then on the factory won't start its own ADR worker for that issue. It
doesn't matter who opened the PR. As with any ADR, the issue's assignee
approves it, and the merge bot merges it.

## How a PR gets reviewed and merged

The bot's own PRs go through:

1. A Process check from the repository's `pr-check` box.
2. A scored review from a `pr-review` box, out of 100. An ADR PR is scored
   on an ADR rubric, not the code one. Below 90, the PR goes back to its
   worker, and the same box reviews what changed. After three reviews it
   goes to a person whatever the score.
3. The merge gate merges a test-only PR on its own. Any other PR waits for a
   person's approval.
4. The merge bot merges a green PR approved at its current head by the
   owner, a co-owner, or someone assigned to the issue it closes. For an
   ADR PR, which says `Part of #N`, that's the issue's assignee, the
   sponsor, whose job it is to review it.

A PR from someone outside the discobox-ai org is a community PR. The factory
labels it `community`, posts that it waits for a team member, and does
nothing more until a discobox-ai org member says go, on the PR or on Slack
(owner, 2026-12-22). After the go-ahead, it gets a safety read of its diff,
then a review for its author. The factory never
merges it. The owner decides whether to merge it, take it over or close it.

A PR from an org member gets no automatic review today. It needs a person to
review and approve it, and then the merge bot merges it once it's green. To
run it through the factory's review instead, ask the owner or a co-owner to
say "take over PR N". The factory then cherry-picks your commits as they are
into a bot PR, credits you, and closes your PR once its own is open.

## Talking to it

Mention Norm on Slack, message it directly, or reply in a thread it's in.
It answers in the channel or thread where you wrote. Notices for the owners,
such as a PR to review or a question from a worker, go to
#factory.

A worker that hits a real choice asks the owner. The full question, with its
options, is posted to #factory. The owner or a co-owner can
answer in that thread.

The dashboard runs in the manager's own box. To see it on your machine, run
your own copy from this repository with your GitHub token:
[`dashboard/README.md`](../dashboard/README.md), "Running it".

## Your own discobox

A discobox you start yourself is yours. The factory only runs the boxes it
launched, and it sees your work through GitHub, so open a PR or comment on
the issue. If you want the factory to take over a box you started, the owner
can adopt it.
