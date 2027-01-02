# PR review eval

This eval tests the rules that the factory uses to judge pull requests. It runs those rules on old pull requests where we already know what people found, and it counts how many of those problems the rules catch.

Use it to answer two questions:

- What does the PR review miss today?
- Did a change to the rules help, or did it only add noise?

The Merge score comments already on the old pull requests cannot answer these questions, because they show only how `pr-review` did with the rules it had then. They also list about none of the problems in the answer key as findings, because the key leaves out every problem that the factory's own review had already raised as a finding.

It does not review new pull requests, and it does not merge anything. It posts nothing to GitHub.

## Words used here

- **Grader.** A set of rules that judges a pull request. The factory has two: `worker-skills/pr-review`, which gives the Merge score, and `worker-skills/pr-check`, which posts the Process check.
- **Case.** One old pull request, frozen at one commit.
- **Answer key.** The problems that people raised on those pull requests.
- **Reading.** One AI reviewer going through one case once.
- **Clean case.** A pull request that people approved without asking for a change.
- **Trial check.** A new check that we are trying out. The factory does not use it yet.

## Architecture

```mermaid
flowchart TB
  subgraph GH["GitHub: discobox-ai/discobox"]
    PRS["Closed PRs and people's comments"]
    CODE["Code, PR text, and issue text"]
  end
  subgraph REPO["This repository"]
    CASES["cases.json<br/>which PRs, at which commit"]
    KEY["answers.json<br/>problems people raised"]
    RULES["worker-skills/pr-review<br/>worker-skills/pr-check<br/>the rules being tested"]
    BASE["baseline/<br/>earlier results"]
  end
  subgraph BOX["Temporary folder, one per case"]
    READER["AI reviewer<br/>can read only this folder"]
  end
  RUN["Run file<br/>scores and findings"]
  MARK["mark and confirm<br/>AI marks first, a person confirms"]
  OUT["report and compare<br/>found, missed, better or worse"]

  PRS -- "load and accept" --> CASES
  PRS -- "load and accept" --> KEY
  CODE --> READER
  CASES --> READER
  RULES --> READER
  READER --> RUN
  RUN --> MARK
  KEY --> MARK
  MARK --> OUT
  BASE --> OUT
```

The answer key has no arrow to the AI reviewer. Claude Code's `--restricted` option stops the reviewer from opening any file outside its temporary folder, and the reviewer has no shell and no web access.

## Process flow

```mermaid
flowchart TB
  subgraph A["Test a change to the rules"]
    A1["Change a rule in worker-skills"] --> A2["run: read the saved PRs"]
    A2 --> A3["mark: AI compares with the answer key"]
    A3 --> A4["confirm: a person checks the marks"]
    A4 --> A5{"compare: more problems found,<br/>and no more false alarms?"}
    A5 -- yes --> A6["Keep the change"]
    A5 -- no --> A7["Drop or fix the change"]
    A7 --> A1
  end
  subgraph B["Add new PRs"]
    B1["About 20 more PRs close"] --> B2["load: AI drafts cases and answers"]
    B2 --> B3["A person sets keep to yes or no"]
    B3 --> B4["accept: they join the dataset"]
    B4 --> B5["run: make a new baseline"]
  end
```

## Test a change to the rules

You need `gh` signed in, and Claude Code signed in.

```sh
# 1. Before the change, read the saved PRs with today's rules. Do not use
#    baseline/review.json instead: it covers only the first 12 cases.
scripts/pr-review-eval run review --repeat 2
scripts/pr-review-eval mark evals/pr-review/runs/<before>.json

# 2. Edit worker-skills/pr-review/SKILL.md, then do the same again.
scripts/pr-review-eval run review --repeat 2
scripts/pr-review-eval mark evals/pr-review/runs/<after>.json

# 3. Check the AI's marks, and say whether each other finding is real.
scripts/pr-review-eval confirm <after>.json 2987-742a967.1:F33=found 2749-cce12fb.1:x1=real

# 4. See whether the change helped.
scripts/pr-review-eval compare <before>.json <after>.json
```

`run process` tests the Process check in the same way. `run steps` and `run upgrade` run the two trial checks.

`confirm` takes each mark by name, so that nobody confirms a mark without reading it. If `mark` fails on some readings, it keeps the others. Run it again to mark the rest.

`--case 2987` reads one PR. `--repeat 2` reads each PR twice. Two readings of the same PR often differ, so never judge a rule change on one reading.

Run the eval when:

- someone changes `worker-skills/pr-review` or `worker-skills/pr-check`,
- the AI model that does the reviews changes, or
- new cases join the dataset.

Do not run it on every pull request. One reading of the first 12 cases took about 4 minutes. At list prices it cost about 16 US dollars for `review` and 8 for `process`. Nobody has run all 23 cases yet. At the same average cost per case, one reading of all 23 would cost about 31 US dollars for `review` and 15 for `process`. It may cost more, because two of the new cases are very large.

## Add new PRs

```sh
scripts/pr-review-eval load --limit 20
```

`load` reads the next 20 PRs that closed after the last load. `loaded.json` holds that time. AI picks out the comments that ask for a change, and the command writes `drafts.json`. Git ignores that file. If AI gives no usable answer for a PR, `failed` lists it. Run `load` again to read only those PRs.

Open `drafts.json` and set each `keep` to `yes` or `no`. Check these for each draft:

- The summary says what the person meant, and names nobody.
- The commit is the one that the person was looking at. The `notes` list names the ones that `load` could not work out.
- A clean case really is clean.
- The factory's own review had not already raised it as a finding. That review is the grader being tested, so its own findings can't be its answer key. This rule leaves out the sponsor's answers to the review's findings on PRs 2772 and 2814. A problem still counts when the review dismissed it, or only asked a question about it, and a person then asked for the fix.
- The problem is new. The `notes` list names each draft from a comment that `answers.json` already cites. One comment can hold several problems, so decide which it is.
- `effort` is `high` for a change to migrations, retries, locks, or high availability. `load` always writes `medium`.

Then run `scripts/pr-review-eval accept`. If a case is already saved, `accept` keeps the saved one and adds the new answers to it.

## Files

| File | What it holds |
|---|---|
| `cases.json` | The saved PRs: number, commit, base commit, time, and the score the factory gave |
| `answers.json` | The answer key: each problem, a link to the comment, and the case that shows it |
| `loaded.json` | The time that the next `load` starts from |
| `baseline/` | Results to compare with |
| `prompts/` | What the AI is told. The factory's own rules are read from `worker-skills/` at each run |
| `src/`, `test/` | The code and its tests |
| `runs/` | Your own runs. Git ignores this folder |

Each answer has a `source`, which says what a reader needs to see the problem:

- `code`: the code alone shows it.
- `issue`: it takes the issue's text.
- `process`: it takes the description, or the record of what was run.
- `intent`: only the sponsor could have known it.

A grader is counted only against the sources it can read. `pr-review` is counted against `code` and `issue`. `pr-check` is counted against `issue` and `process`. No grader is counted against `intent`.

## How the first PRs were chosen

The first 12 cases came from 114 closed pull requests in `discobox-ai/discobox`. The 114 are the last 100 closed pull requests on 2027-01-01, and 14 older ones from the owner's last 50. They closed over 11 days, between 2026-12-21 and 2027-01-01.

- **Problems.** People asked for 33 fixes, on 13 of the 114 pull requests. The answer key has changed a little since then.
- **Cases with known problems.** Seven of those 13 pull requests became cases at first.
- **Clean cases.** Five came from 80 merged pull requests that scored 90 or more and that people approved without asking for a fix. Nobody recorded why those five were picked.
- **Cases added later for known answers.** Four more cases test F21, F22, F24, F29, and F35. They are PR 2772, PR 2800, an earlier commit of PR 2958, and a later commit of PR 2639.
- **Cases added from a wider search.** Seven more cases, with F36 to F42, came from the 578 pull requests that closed between 2026-12-01 and 2027-01-02. In each one, a person asked for a fix on a commit that had already scored 90 or more. In two of them the review had not raised the problem at all. In three it had dismissed the problem, and in two it had only asked a question about it. The same search found F43 to F46, which have no case because only the sponsor could have known them.

The dataset now has 23 cases from 21 pull requests.

## Results on 2027-01-01

These results cover only the first 12 cases. No run has read the 11 cases added later.

**These numbers are unconfirmed.** AI made all 36 marks in `review.json` and all 5 in `process.json`. Nobody has checked the 22 other findings in `review.json` or the 2 in `process.json`, so we do not know how many are false alarms.

| What ran | File | Found | Noticed, but dismissed | Missed |
|---|---|---|---|---|
| `pr-review`, 12 PRs, 2 readings each | `review.json` | 4 of 18, and 2 in part | 1 | 11 |
| `pr-check`, 12 PRs, 1 reading each | `process.json` | 0 of 5 | 2 | 3 |

What the results show:

- **Scores are steadier than findings.** In `review.json`, two readings of one PR differ by at most 5 points: PR 2814 scored 85 and 90. Only one of those two readings found its known problem, F15.
- **A single full review does not stop most of these PRs.** In `review.json`, 3 of 14 readings of PRs with known problems scored below 90. Two of the three were PR 2639.
- **The reviewer often sees a problem and dismisses it.** In `review.json` it only ever dismissed F07. It raised F13, F15, and F31 in one reading, and dismissed each in the other. The Process check noticed two problems and never raised them.
- **Some problems were never noticed.** No reading of `pr-review` noticed eight of them, not even the earlier readings described below: F01, F02, F04, F05, F06, F09, F28, and F33. Six are about upgrades and removed code in PR 2639. Two are steps in an issue.

### Earlier runs, started by hand

Three runs came before this tool. Their files are not saved here, because they cannot be compared fairly with a new run. Nothing enforced that the reviewers stayed in their folder, and nobody recorded the exact model or the cost. They also used the `pr-review` rules from before the 2026-12-28 cap of 89 for a longer timeout.

- **`pr-review`, 13 readings.** They found 7 of 18 problems, and 1 in part. One reading alone found 29% on average, against 14% in `review.json`. We do not know why.
- **Trial step check, 3 PRs.** It found 1 of 2 problems.
- **Trial upgrade check, 3 PRs.** It found 3 of 10 problems, and 1 in part.

PR 2749 is marked clean, but every reading reported the same problem in it: moving a protected box can print "Archived" when the server refused to archive it. Nobody has run it to check.

## What this eval cannot tell you

- **The dataset is small, and one comment dominates it.** 10 of the 27 problems that `pr-review` is now counted against come from one comment on PR 2639. That comment scores the PR on the `pr-review` rubric, so it looks like another rubric review. For those 10, the eval may compare one rubric review with another.
- **The results for PR 2789 are a later run.** Its first folder held issue 2788, which was linked to the PR only later. `review.json` and `process.json` hold the run made after that was fixed.
- **The answer key may be incomplete.** It lists what a person asked for before the merge. One entry can hold several small requests, and people miss things too.
- **The reviewer is not set up exactly like the factory's.** It has no shell and no git history, and the effort for each PR is fixed in `cases.json`.
- **A clean case may hide a problem.** People approving a PR does not prove that it has none.
- **It tests a first full review only.** The factory's later reviews read only what changed since the last one, and this eval does not replay them.
- **Part of the Process check is not tested.** The reviewer cannot open screenshots or see CI results.
- **The trial checks were written after seeing what was missed.** Test them on new PRs before you trust their numbers.
- **Some answers test whether the reviewer acts on what it sees.** In six of the eight newest cases, the factory's own review had already noticed the problem: F35, F38, F39, F40, F41, and F42. For F39 and F42, the PR's description also says that the problem is there.
- **Eleven answers are about what the sponsor wanted.** No rule about code can find those.

## Before you push

This repository is public. `answers.json` names no people, and it links to comments instead of quoting them. Keep it that way, and read a run before you copy it to `baseline/`.
