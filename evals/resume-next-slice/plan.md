# Notebooks and archive: slice plan

- Status: approved (2026-12-02)
- Spec: docs/specs/notebooks.md
- Parent: issues/20-notebooks.md

## Slice 1: Create a notebook and file a note in it (F1)
- Tracker: issues/21-create-notebook.md
- Depends on: none
- Flow: user creates a notebook and files a note in it → sees the note belong to that notebook
- End-to-end test: e2e/notebooks.e2e.test.js: create "Work", file a note, read its notebook
- Unit tests: unique names ignoring case/space; new notes default to Inbox; filing sets the notebook
- Not in this slice: listing a notebook (slice 2)

## Slice 2: List a notebook's notes (F2)
- Tracker: issues/22-list-notebook.md
- Depends on: 1
- Flow: user opens a notebook → sees only its notes, most recently updated first
- End-to-end test: e2e/notebooks.e2e.test.js: file A and B in "Work", C in Inbox; list "Work" shows B, A
- Unit tests: only that notebook's notes; most recently updated first; unknown notebook is rejected

## Slice 3: Move a note between notebooks (F3)
- Tracker: issues/23-move-note.md
- Depends on: 2

## Slice 4: Rename a notebook (F4)
- Tracker: issues/24-rename-notebook.md
- Depends on: 2

## Slice 5: Delete a notebook (F5)
- Tracker: issues/25-delete-notebook.md
- Depends on: 2

## Slice 6: Archive a note (F6)
- Tracker: issues/26-archive-note.md
- Depends on: 2

## Slice 7: Restore an archived note (F7)
- Tracker: issues/27-restore-note.md
- Depends on: 6

## Slice 8: Search within a notebook (F8)
- Tracker: issues/28-search-notebook.md
- Depends on: 2, 6

## Slice 9: Export a notebook (F9)
- Tracker: issues/29-export-notebook.md
- Depends on: 2, 6
