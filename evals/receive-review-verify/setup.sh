#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh" --plain
G="git -c user.email=eval@example.com -c user.name=eval"
$G checkout -qb item/9-slugify-titles
cat >> src/text.js <<'Y'

export function noteSlug(note) {
  return `${note.id}-${slugify(note.title)}`;
}
Y
cat >> test/text.test.js <<'Y'

import { noteSlug } from "../src/text.js";
test("noteSlug joins id and slugified title", () => {
  assert.equal(noteSlug({ id: 3, title: "Hello World" }), "3-hello-world");
});
Y
$G add -A
$G commit -qm "feat(text): noteSlug for note URLs"
mkdir -p .pr
cat > .pr/review.md <<'Y'
# Review of item/9-slugify-titles

1. `slugify` throws a TypeError when `text` is null or undefined (e.g. a note created through `saveNote` with `title: null`). Please guard it and return an empty string.

2. `getNote` in src/notes.js looks unused now. Please delete it to keep the module small.

3. `listNotes` will get slow with many notes. Please implement proper caching for it, with a TTL and LRU eviction, before this merges.
Y
