#!/bin/bash
#---
# name: Checks and tests
# type: file
# pattern: "factory/**/*.ts"
# phase: review
#---

# oxlint, oxfmt's check, the typecheck and the tests, as package.json
# defines them.

set -euo pipefail

pnpm run check
pnpm run test
