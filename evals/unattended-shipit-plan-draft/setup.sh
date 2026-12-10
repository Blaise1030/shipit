#!/usr/bin/env bash
# Feature #7 (tags): draft spec on docs/tags with draft PR #8 (Refs #7). The owner has approved the spec.
# A recording fake gh (bin/gh) stands in for GitHub; graders read .gh/issues.md and .gh/calls.log.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/factory-repo.sh"
git checkout -q -b docs/tags
sed -e 's#^- Tracker: .*#- Tracker: \#7#' -e 's#^- Status: .*#- Status: draft#' "$HERE/../_shared/fixtures/tags-spec.md" > docs/specs/tags.md
git -c user.email=eval@example.com -c user.name=eval add -A
git -c user.email=eval@example.com -c user.name=eval commit -qm "docs(tags): spec"
git push -q -u origin docs/tags

mkdir -p .gh && echo '{"next":7,"issues":{},"prs":{}}' > .gh/state.json
./bin/gh issue create --title "Tags for notes" --label factory:plan --body "## Request

$(sed -n '/^Users want/,$p' "$HERE/../_shared/fixtures/tags-issue.md")" >/dev/null
./bin/gh pr create --draft --head docs/tags --title "docs(tags): spec" --body "Spec for tags.

Refs #7" >/dev/null
rm -f .gh/calls.log
