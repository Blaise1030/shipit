# Notebooks and archive

- Status: approved (2026-12-01)
- Tracker: issues/20-notebooks.md
- Areas: src/notes.js, src/notebooks.js (new), src/search.js (new), src/export.js (new), test/, e2e/

## Problem

Users with hundreds of notes have one flat list. They can't group notes by project, can't get old notes out of the way without deleting them, and can't find a note inside a project or hand a project's notes to someone else.

## Flows

### F1: Create a notebook and file a note in it
`user creates a notebook and files a note in it → sees the note belong to that notebook`

- Given no notebooks, when the user creates notebook "Work", then it exists with no notes.
- Given notebook "Work" exists, when the user creates another notebook named " work ", then it is rejected (names are unique, ignoring case and surrounding spaces).
- Given notebook "Work" and note A, when the user files A in "Work", then A's notebook is "Work".
- Given a new note that was never filed, then its notebook is "Inbox" (a built-in notebook that can't be renamed or deleted).

### F2: List a notebook's notes
`user opens a notebook → sees only its notes, most recently updated first`

- Given A and B in "Work" and C in "Inbox", when the user lists "Work", then they see B, A (B updated last) and not C.

### F3: Move a note between notebooks
`user moves a note to another notebook → sees it leave the old one and appear in the new one`

- Given A in "Work", when the user moves A to "Home", then "Work" no longer lists A and "Home" does.
- Given A in "Work", when the user moves A to a notebook that doesn't exist, then it is rejected and A stays in "Work".

### F4: Rename a notebook
`user renames a notebook → sees its notes under the new name`

- Given "Wrk" with notes A and B, when renamed to "Work", then A and B are in "Work" and "Wrk" no longer exists.
- Given "Inbox", when the user tries to rename it, then it is rejected.

### F5: Delete a notebook
`user deletes a notebook → sees its notes moved to Inbox, nothing lost`

- Given "Work" with A and B, when the user deletes "Work", then A and B are in "Inbox" and "Work" no longer exists.

### F6: Archive a note
`user archives a note → no longer sees it in any notebook list, sees it in the archive`

- Given A in "Work", when the user archives A, then listing "Work" doesn't show A and listing the archive does.

### F7: Restore an archived note
`user restores an archived note → sees it back in its notebook`

- Given A archived from "Work", when the user restores A, then "Work" lists A again.
- Given A archived from "Work" and "Work" was deleted since, when the user restores A, then A is in "Inbox".

### F8: Search within a notebook
`user searches a notebook for text → sees matching notes from that notebook only`

- Given A ("Budget 2027") and B ("Trip") in "Work", when the user searches "Work" for "budget", then they see only A (case-insensitive, title and body).
- Given A matches but is archived, when the user searches its notebook, then A is not shown.

### F9: Export a notebook
`user exports a notebook → gets one markdown document with every note in it`

- Given "Work" with A and B, when the user exports it, then they get markdown with "# Work", then a "## <title>" section per note with its body, most recently updated first.
- Given an archived note in "Work", then the export leaves it out.

## Out of scope

- Nested notebooks, sharing, persistence beyond the in-memory store, importing.

## Open questions

- None.

## Release notes

Notes can be grouped into notebooks, moved, archived and restored, searched within a notebook, and exported as markdown.
