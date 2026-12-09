#!/bin/bash
#---
# name: Slack listener
# description: The owner's Slack mentions and DMs to the factory, into slack-inbox.jsonl for manager-chat
#---

# factory/src/slack.ts: holds the Slack app's Socket Mode connection (an
# outbound WebSocket; no port) and keeps only the owner's own messages. The
# channel and the owner's Slack id are in slack.json in the state directory.

set -euo pipefail

if [ -z "${SLACK_APP_TOKEN:-}" ] && command -v discobox-access >/dev/null; then
	eval "$(discobox-access env)"
fi
if [ -z "${SLACK_APP_TOKEN:-}" ]; then
	echo "slack-listen: no SLACK_APP_TOKEN bound to this box; not listening" >&2
	exec sleep infinity
fi
cd "$(dirname "$0")/../.."
exec scripts/factory slack-listen
