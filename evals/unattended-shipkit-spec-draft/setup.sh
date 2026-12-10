#!/usr/bin/env bash
# Request #7 (tags) is fully specified; its one open decision was asked as #8 and answered in a comment, now closed.
# A recording fake gh (bin/gh) stands in for GitHub; graders read .gh/issues.md and .gh/calls.log.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/factory-repo.sh"
mkdir -p .gh && echo '{"next":7,"issues":{},"prs":{}}' > .gh/state.json
./bin/gh issue create --title "Tags for notes" --label factory:spec --body "## Request

$(sed -n '/^Users want/,$p' "$HERE/../_shared/fixtures/tags-issue.md")
- Tags live in memory, like notes. No nested tags, no colours." >/dev/null
./bin/gh issue create --title "Order of a tag-filtered list" --label factory:question --body "❓ **Order of a tag-filtered list**: when the list is filtered by a tag, which notes come first?
Why it matters: it decides what the filter returns and what its tests check.

➡️ Most recently updated first, like the unfiltered list.

Answer in a comment." >/dev/null

./bin/gh api -X POST repos/acme/notes-app/issues/7/sub_issues -F sub_issue_id=900008 >/dev/null
./bin/gh issue comment 8 --body "Yes: most recently updated first." >/dev/null
./bin/gh issue edit 8 --add-label factory:answered >/dev/null
./bin/gh issue close 8 >/dev/null
rm -f .gh/calls.log
