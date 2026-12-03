#!/bin/bash
#---
# name: Checks and tests
# type: file
# pattern: "{factory/**/*.ts,dashboard/**/*.ts,dashboard/**/*.tsx,dashboard/**/*.js,dashboard/**/*.css}"
# phase: review
#---

# oxlint, oxfmt's check, the typecheck and the tests, as package.json
# defines them.

set -euo pipefail

pnpm run check
pnpm run test
