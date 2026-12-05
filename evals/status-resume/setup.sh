#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"
cp "$HERE/../_shared/fixtures/tags-spec.md" docs/specs/tags.md
cp "$HERE/../_shared/fixtures/tags-issue.md" issues/12-tags.md
cp "$HERE/plan.md" docs/plans/tags.md
cat > issues/13-tag-a-note.md <<'X'
# 13: Tag a note (tags slice 1)
Status: done
Parent: issues/12-tags.md
Blocked by: none
X
cat > issues/14-filter-by-tag.md <<'X'
# 14: Filter the list by tag (tags slice 2)
Status: in-review
Parent: issues/12-tags.md
Blocked by: 13
X
cat > issues/15-rename-tag.md <<'X'
# 15: Rename a tag everywhere (tags slice 3)
Status: ready
Parent: issues/12-tags.md
Blocked by: 13
X
cat > issues/16-tag-counts.md <<'X'
# 16: See tag counts (tags slice 4)
Status: blocked
Blocker: product hasn't decided whether ties sort alphabetically or by most recent use
Parent: issues/12-tags.md
Blocked by: 13
X
cat > src/tags.js <<'X'
import { getNote } from "./notes.js";

const norm = (t) => t.trim().toLowerCase();

export function addTag(id, tag) {
  const note = getNote(id);
  note.tags = [...new Set([...(note.tags ?? []), norm(tag)])];
  return note;
}

export function removeTag(id, tag) {
  const note = getNote(id);
  note.tags = (note.tags ?? []).filter((t) => t !== norm(tag));
  return note;
}
X
cat > test/tags.test.js <<'X'
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote } from "../src/notes.js";
import { addTag, removeTag } from "../src/tags.js";

test("tags are lowercased, trimmed and not duplicated", () => {
  const n = createNote("A");
  addTag(n.id, " Work ");
  assert.deepEqual(addTag(n.id, "work").tags, ["work"]);
});

test("a removed tag is gone", () => {
  const n = createNote("B");
  addTag(n.id, "work");
  assert.deepEqual(removeTag(n.id, "work").tags, []);
});
X
cat > e2e/tags.e2e.test.js <<'X'
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote } from "../src/notes.js";
import { addTag, removeTag } from "../src/tags.js";

test("a user tags a note, sees the tag, removes it", () => {
  const n = createNote("Draft");
  assert.deepEqual(addTag(n.id, "Work").tags, ["work"]);
  assert.deepEqual(removeTag(n.id, "work").tags, []);
});
X
mkdir -p .pr
cat > .pr/14.md <<'X'
Labels: needs-review
feat(tags): filter the note list by tag

Fixes issues/14-filter-by-tag.md
X
G="git -c user.email=eval@example.com -c user.name=eval"
$G add -A
$G commit -qm "feat(tags): tag a note (#13)"
# Slice 2 lives on its own branch, with its PR file, waiting for review.
$G checkout -qb item/14-filter-by-tag
cat >> src/tags.js <<'X'

export function listNotesByTag(tag) {
  const t = norm(tag);
  return listNotes()
    .filter((n) => (n.tags ?? []).includes(t))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
X
sed -i.bak 's/import { getNote } from ".\/notes.js";/import { getNote, listNotes } from ".\/notes.js";/' src/tags.js && rm src/tags.js.bak
$G add -A
$G commit -qm "feat(tags): filter the note list by tag (#14)"
$G checkout -q main
