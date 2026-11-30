#!/bin/bash
#---
# name: Format
# type: file
# pattern: "factory/**/*.ts"
# notify_llm: false
#---

# Thin trigger: the rule lives in package.json, so the hook and `pnpm run fmt`
# cannot drift.

set -euo pipefail

pnpm run fmt
