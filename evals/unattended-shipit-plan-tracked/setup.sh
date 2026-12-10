#!/usr/bin/env bash
# Feature #7 (tags): approved spec and draft plan on docs/tags, draft PR #8 (Refs #7). A run before this one
# crashed after creating and linking slice 1 (#9, marker, no label yet). The owner has approved the plan.
# A recording fake gh (bin/gh) stands in for GitHub; graders read .gh/issues.md and .gh/calls.log.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/factory-repo.sh"
git checkout -q -b docs/tags
sed -e 's#^- Tracker: .*#- Tracker: \#7#' "$HERE/../_shared/fixtures/tags-spec.md" > docs/specs/tags.md
cp "$HERE/tags-plan.md" docs/plans/tags.md
git -c user.email=eval@example.com -c user.name=eval add -A
git -c user.email=eval@example.com -c user.name=eval commit -qm "docs(tags): spec and slice plan"
git push -q -u origin docs/tags

mkdir -p .gh && echo '{"next":7,"issues":{},"prs":{}}' > .gh/state.json
./bin/gh issue create --title "Tags for notes" --label factory:plan --label factory:awaiting-approval --label factory:approved --body "## Request

$(sed -n '/^Users want/,$p' "$HERE/../_shared/fixtures/tags-issue.md")" >/dev/null
./bin/gh pr create --draft --head docs/tags --title "docs(tags): spec and slice plan" --body "Spec and slice plan for tags.

Refs #7" >/dev/null
./bin/gh issue create --title "Slice 1: Tag a note" --body "$(sed -n '/^## Slice 1:/,/^## Slice 2:/p' docs/plans/tags.md | sed '$d')

Blocked by: none

<!-- shipit-factory:slice -->" >/dev/null
./bin/gh api -X POST repos/acme/notes-app/issues/7/sub_issues -F sub_issue_id=900009 >/dev/null
rm -f .gh/calls.log
