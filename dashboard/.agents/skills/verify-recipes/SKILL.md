---
name: verify-recipes
description: Run the manager dashboard and exercise PR and issue analysis, cached cards, and rendering from the browser.
---

Use `pnpm install --frozen-lockfile` in the manager repository. Start the
actual server with `PORT=4101 DASHBOARD_DATA_DIR=<scratch-data> pnpm --filter
manager-dashboard run start`. Use a separate data directory so the test does
not replace the manager's cache. The server binds loopback.

Seed representative collected PR JSON under `<scratch-data>/<owner>/<repo>`
using the shape in `dashboard/test/fixtures.ts`. To avoid touching live
GitHub, put a fixture `gh` on PATH that returns the waiting-issues GraphQL
shape in `dashboard/pipeline/issues.graphql` and stub GitHub watch probes.
A local Git repository in `<scratch-data>/repos/<owner>/<repo>` with a
fresh millisecond timestamp in `.git/prr-fetched` exercises card context.
Use an empty Git remote or omit the checkout to exercise thread-only cards.

Open the PR and issue routes or the decision round with Chromium. Reload as
the analyses finish and look for the generated summary, options and draft
replies. For cache reuse, open a page again and check that the analysis
file's generation time stays fixed. Change a fixture head, issue timestamp
or cached model to observe refresh. A malformed response or failed model
invocation should preserve the old result and back off on another view.
