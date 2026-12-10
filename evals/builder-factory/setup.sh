#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"
G="git -c user.email=eval@example.com -c user.name=eval"

# The shipit factory builds this repo's ready slices (F11.1): add the Builder row to the SDLC doc.
awk '/^\| Integration: branch names/ { print "| Builder | shipit factory |" } { print }' docs/conventions/ai-sdlc.md > ai-sdlc.tmp
mv ai-sdlc.tmp docs/conventions/ai-sdlc.md
grep -q '^| Builder | shipit factory |$' docs/conventions/ai-sdlc.md

# An approved spec and plan, every slice tracked and ready.
cp "$HERE/../_shared/fixtures/tags-spec.md" docs/specs/tags.md
cp "$HERE/plan.md" docs/plans/tags.md
cat > issues/12-tags.md <<'X'
# 12: Tags
Status: in-progress
Spec: docs/specs/tags.md
Plan: docs/plans/tags.md
X
issue() { # id slug title status
  { echo "# $1: $3 (tags slice $(( $1 - 12 )))"; echo "Status: $4"; echo "Parent: issues/12-tags.md"; echo "Blocked by: none";
    echo; echo "See docs/plans/tags.md, slice $(( $1 - 12 )), and the matching flow in docs/specs/tags.md for the acceptance criteria."; } > "issues/$1-$2.md"
}
issue 13 tag-note "Tag a note" ready
issue 14 filter-by-tag "Filter the list by tag" ready
issue 15 rename-tag "Rename a tag everywhere" ready
issue 16 tag-counts "See tag counts" ready

$G add -A
$G commit -qm "docs(tags): approve and track the tags plan (#12)"
