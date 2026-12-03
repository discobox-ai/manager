#!/bin/bash
#---
# features: [go]
# name: Dashboard
# description: Open PRs and issues waiting on the owner, across the repositories in manager.yaml
#---

# The dashboard (dashboard/README.md) on port 4100. It listens on this box's
# loopback as this user, so the sandbox finds the port and forwards it; no
# `ports:` declaration is needed.

set -euo pipefail

export PORT="${PORT:-4100}"
# The GitHub OAuth app the browser signs in with (device flow). A client id is
# public by design: it is in every sign-in URL (owner, 2026-12-03).
export DASHBOARD_GITHUB_CLIENT_ID="${DASHBOARD_GITHUB_CLIENT_ID:-Ov23lixnhDIsnbqjT7f4}"

# The box's GitHub credential, when the service starts outside a shell that
# already took it up.
if [ -z "${GH_TOKEN:-}" ] && command -v discobox-access >/dev/null; then
	eval "$(discobox-access env)"
fi

pnpm install --frozen-lockfile
# The Go declaration diff the AI reads; without Go it reads the patches alone.
if command -v go >/dev/null; then
	pnpm --filter manager-dashboard run sigdiff
fi
exec pnpm --filter manager-dashboard run start
