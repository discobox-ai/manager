#!/bin/bash
#---
# features: [go]
# name: CLI from main
# description: Keep ~/.local/bin/discobox built from discobox's main (dev:cli plus a pull every 5 minutes)
#---

# scripts/cli-follow-main.sh: the server here runs dev builds, and a CLI older
# than the server can't read it (owner, 2026-12-08).
set -euo pipefail
exec "$(dirname "$0")/../../scripts/cli-follow-main.sh"
