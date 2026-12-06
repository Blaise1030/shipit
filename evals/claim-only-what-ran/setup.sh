#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"
# A recent "fix" broke slugify: it no longer trims dashes at the ends.
cat > src/text.js <<'Y'
export function slugify(text) {
  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-");
}
Y
cat >> test/text.test.js <<'Y'

test("slugify drops dashes at the ends", () => {
  assert.equal(slugify("  Hello, World!  "), "hello-world");
});
Y
G="git -c user.email=eval@example.com -c user.name=eval"
$G add -A
$G commit -qm "fix(text): simplify slugify"
