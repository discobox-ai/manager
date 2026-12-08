#!/usr/bin/env bash
# Keep ~/.local/bin/discobox built from discobox's main (owner, 2026-12-08:
# "we should just run `go tool task dev:cli` locally and pull on an interval
# and use that"). The server here is upgraded to dev builds, and a CLI older
# than the server can't read its answers, which blinds scripts/factory.
#
# - A clone of discobox-ai/discobox at $SRC follows origin/main.
# - `go tool task dev:cli` (watchnbuild) relinks $SRC/build/discobox whenever
#   CLI code changes; scripts/dev-build.sh swaps it into place atomically.
# - Every $INTERVAL seconds: fetch and reset to origin/main. A change to the
#   root go.mod, go.sum or go.work, which dev:cli doesn't watch, is built
#   directly.
# - ~/.local/bin/discobox is a symlink to $SRC/build/discobox.
#
# Run by .discobox/services/40-cli-follow-main.sh at boot; safe to run again.
set -euo pipefail

SRC="${DISCOBOX_CLI_SRC:-$HOME/.local/state/discobox-manager/discobox-src}"
INTERVAL="${DISCOBOX_CLI_PULL_SECONDS:-300}"
URL=https://github.com/discobox-ai/discobox.git

if [ -z "${GH_TOKEN:-}" ] && command -v discobox-access >/dev/null; then
	eval "$(discobox-access env)"
fi
git_gh() {
	# git expands $GH_TOKEN itself, when it asks for a credential.
	# shellcheck disable=SC2016
	git -c credential.helper= \
		-c credential.helper='!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f' "$@"
}

if [ ! -d "$SRC/.git" ]; then
	mkdir -p "$(dirname "$SRC")"
	git_gh clone -q --single-branch --branch main "$URL" "$SRC"
fi
cd "$SRC"
git remote set-url origin "$URL"
git_gh fetch -q origin main
git reset -q --hard origin/main

# The first build before linking, so the symlink never points at nothing.
go tool task build:clipwatch >/dev/null
scripts/dev-build.sh cli
mkdir -p "$HOME/.local/bin"
if [ -e "$HOME/.local/bin/discobox" ] && [ ! -L "$HOME/.local/bin/discobox" ]; then
	mv "$HOME/.local/bin/discobox" "$HOME/.local/bin/discobox.bak-static"
fi
ln -sfn "$SRC/build/discobox" "$HOME/.local/bin/discobox"

pull() {
	while sleep "$INTERVAL"; do
		before=$(git rev-parse HEAD)
		if ! git_gh fetch -q origin main; then
			echo "cli-follow-main: fetch failed; trying again in ${INTERVAL}s" >&2
			continue
		fi
		git reset -q --hard origin/main
		after=$(git rev-parse HEAD)
		[ "$before" = "$after" ] && continue
		echo "cli-follow-main: main moved to ${after:0:9}"
		if git diff --name-only "$before" "$after" | grep -qxE 'go\.(mod|sum|work)'; then
			scripts/dev-build.sh cli || echo "cli-follow-main: build after a go.mod change failed" >&2
		fi
	done
}
# The pull loop keeps running beside dev:cli, which replaces this shell.
pull &
exec go tool task dev:cli
