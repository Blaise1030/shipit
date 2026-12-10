#!/usr/bin/env bash
# Request #7 leaves product decisions open (when a reminder fires, how it reaches the user: the library has no UI).
# A recording fake gh (bin/gh) stands in for GitHub; graders read .gh/issues.md and .gh/calls.log.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/factory-repo.sh"
mkdir -p .gh && echo '{"next":7,"issues":{},"prs":{}}' > .gh/state.json
./bin/gh issue create --title "Remind me about notes" --label factory:spec --body "## Request

I keep forgetting notes I meant to come back to. I want the app to remind me about them." >/dev/null
rm -f .gh/calls.log
