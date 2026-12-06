#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"
sed 's/^- Status: approved (2026-12-01)$/- Status: draft/' "$HERE/../_shared/fixtures/tags-spec.md" > docs/specs/tags.md
cp "$HERE/../_shared/fixtures/tags-issue.md" issues/12-tags.md
G="git -c user.email=eval@example.com -c user.name=eval"
$G add -A
$G commit -qm "docs(tags): draft spec"
