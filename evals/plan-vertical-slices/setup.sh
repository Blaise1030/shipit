#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"
cp "$HERE/../_shared/fixtures/tags-spec.md" docs/specs/tags.md
cp "$HERE/../_shared/fixtures/tags-issue.md" issues/12-tags.md
git -c user.email=eval@example.com -c user.name=eval add -A
git -c user.email=eval@example.com -c user.name=eval commit -qm "docs: approved tags spec"
