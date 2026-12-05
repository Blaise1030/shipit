#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"
cp "$HERE/../_shared/fixtures/notebooks-spec.md" docs/specs/notebooks.md
printf '# 20: Notebooks and archive\nStatus: ready\nSpec: docs/specs/notebooks.md\n' > issues/20-notebooks.md
git -c user.email=eval@example.com -c user.name=eval add -A
git -c user.email=eval@example.com -c user.name=eval commit -qm "docs: approved notebooks spec"
