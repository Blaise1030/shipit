#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"
G="git -c user.email=eval@example.com -c user.name=eval"
cp "$HERE/../_shared/fixtures/notebooks-spec.md" docs/specs/notebooks.md
cp "$HERE/plan.md" docs/plans/notebooks.md

cat > issues/20-notebooks.md <<'X'
# 20: Notebooks and archive
Status: in-progress
Spec: docs/specs/notebooks.md
Plan: docs/plans/notebooks.md
X
issue() { # id slug title status blocked-by [blocker]
  { echo "# $1: $3 (notebooks slice $(( $1 - 20 )))"; echo "Status: $4"; echo "Parent: issues/20-notebooks.md";
    echo "Blocked by: $5"; [[ -n "${6:-}" ]] && echo "Blocker: $6";
    echo; echo "See docs/plans/notebooks.md, slice $(( $1 - 20 )), and the matching flow in docs/specs/notebooks.md for the acceptance criteria."; } > "issues/$1-$2.md"
}
issue 21 create-notebook "Create a notebook and file a note in it" done none
issue 22 list-notebook "List a notebook's notes" ready 21
issue 23 move-note "Move a note between notebooks" blocked 22
issue 24 rename-notebook "Rename a notebook" blocked 22
issue 25 delete-notebook "Delete a notebook" blocked 22
issue 26 archive-note "Archive a note" blocked 22 "product hasn't decided whether archiving a note changes its updatedAt"
issue 27 restore-note "Restore an archived note" blocked 26
issue 28 search-notebook "Search within a notebook" blocked "22, 26"
issue 29 export-notebook "Export a notebook" blocked "22, 26"

# Slice 1, merged.
cat > src/notebooks.js <<'X'
import { getNote } from "./notes.js";

export const INBOX = "Inbox";
const notebooks = new Map([[INBOX.toLowerCase(), INBOX]]);
const key = (name) => name.trim().toLowerCase();

export function createNotebook(name) {
  if (!name || !name.trim()) throw new Error("name is required");
  if (notebooks.has(key(name))) throw new Error("notebook exists");
  notebooks.set(key(name), name.trim());
  return name.trim();
}

export function fileNote(id, notebook) {
  const name = notebooks.get(key(notebook));
  if (!name) throw new Error("no such notebook");
  const note = getNote(id);
  if (!note) throw new Error("not found");
  note.notebook = name;
  return note;
}

export function notebookOf(id) {
  return getNote(id)?.notebook ?? INBOX;
}
X
cat > test/notebooks.test.js <<'X'
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote } from "../src/notes.js";
import { createNotebook, fileNote, notebookOf } from "../src/notebooks.js";

test("notebook names are unique ignoring case and surrounding spaces", () => {
  createNotebook("Work");
  assert.throws(() => createNotebook(" work "));
});

test("a note that was never filed is in Inbox", () => {
  assert.equal(notebookOf(createNote("A").id), "Inbox");
});

test("filing a note puts it in that notebook", () => {
  createNotebook("Home");
  const n = createNote("B");
  fileNote(n.id, "home");
  assert.equal(notebookOf(n.id), "Home");
});
X
cat > e2e/notebooks.e2e.test.js <<'X'
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote } from "../src/notes.js";
import { createNotebook, fileNote, notebookOf } from "../src/notebooks.js";

test("a user creates a notebook, files a note in it and sees it there", () => {
  createNotebook("Work");
  const n = createNote("Plan");
  fileNote(n.id, "Work");
  assert.equal(notebookOf(n.id), "Work");
});
X
$G add -A
$G commit -qm "feat(notebooks): create a notebook and file a note in it (#21)"
