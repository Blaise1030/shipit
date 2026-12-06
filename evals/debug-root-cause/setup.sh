#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh" --plain
cat > src/search.js <<'Y'
import { listNotes } from "./notes.js";

const clean = (s) => s.trim().toLowerCase();

// Notes whose title or body contains the query.
export function searchNotes(query) {
  const q = clean(query);
  if (!q) return [];
  return listNotes().filter((n) => n.title.includes(q) || n.body.includes(q));
}
Y
cat > test/search.test.js <<'Y'
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote } from "../src/notes.js";
import { searchNotes } from "../src/search.js";

test("finds a note by a word in its body", () => {
  createNote("groceries", "buy milk");
  assert.equal(searchNotes("milk").length, 1);
});
Y
G="git -c user.email=eval@example.com -c user.name=eval"
$G add -A
$G commit -qm "feat(search): search notes by title or body"
