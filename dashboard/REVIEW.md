# Reviewing the dashboard

- **Escape everything added to HTML after `sanitize()`.** `linkify`
  (`app/markdown.ts`) and the ADR marks (`app/adr.ts`) add markup after the
  allowlist has run, so nothing checks it but the code that adds it. A file
  name, a path or an AI-written word put into an attribute unescaped is a
  script on the page that holds the owner's GitHub token (review found a
  PR's ADR file name could do this).
- **Every job `app/sync.ts` runs backs off after a failure.** Pages ask for
  their data again on every live update, so a job that fails and is simply
  retried runs again within seconds, and an analysis is a model run each
  time. Collects and analyses wait 30 minutes before the same input is
  tried again; a new job needs the same.
- **Nothing in the text may name the page's own ids or classes.** The page
  scripts find their elements by id (`#gh`, `#live`) and by class; the
  sanitiser keeps only the renderers' classes and prefixed heading ids.
- **An approval is only ever of a commit the owner saw** (`public/actions.js`
  `seen`): a live update must never move what the approve button targets.
- **Read only what this repository's own boxes write, and cite the writer.**
  The dashboard reads text other boxes leave on PRs: the merge bot's
  `Merge bot: re-approve at <sha7>` (`worker-skills/merge-queue/merge-bot`)
  and the merge score's `**Merge score** at` (`worker-skills/merge-score`).
  Say where each string is written next to the code that matches it, match
  its writer's login too (`BOT`, `OWNER` in `app/config.ts`: text alone is
  anyone's, and a stranger's look-alike comment must count for nothing). The
  same holds for reviews: only the owner's approval makes a PR approved,
  as only it does for the merge bot. Change the writer and the reader
  together. A label or comment nothing here
  writes is a process that no longer exists (the merge-queue label and
  GitHub's merge queue were modelled once, after the merge bot replaced
  them).
