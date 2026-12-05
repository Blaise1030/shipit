# Tags

- Status: approved (2026-12-01)
- Tracker: issues/12-tags.md
- Areas: src/notes.js, src/tags.js (new), test/, e2e/

## Problem

Users with many notes can't group them. They scroll the whole list to find related notes, and have no way to fix a typo in a grouping once it's spread across notes.

## Flows

### F1: Tag a note
`user adds or removes a tag on a note → sees the note's tags`

Acceptance criteria:
- Given a note, when the user adds the tag "Work", then the note's tags are ["work"] (tags are lowercased and trimmed).
- Given a note tagged "work", when the user adds "work" again, then the note still has one "work" tag.
- Given a note tagged "work", when the user removes "work", then the note has no tags.

### F2: Filter the list by tag
`user filters the note list by a tag → sees only notes with that tag, most recently updated first`

Acceptance criteria:
- Given notes A (tagged "work") and B (untagged), when the user lists notes with tag "work", then only A is returned.
- Given no note has tag "home", when the user lists notes with tag "home", then the list is empty.

### F3: Rename a tag everywhere
`user renames a tag → sees every note that had the old tag carry the new one`

Acceptance criteria:
- Given notes A and B tagged "wrk", when the user renames "wrk" to "work", then A and B are tagged "work" and no note is tagged "wrk".
- Given note A tagged "wrk" and "work", when the user renames "wrk" to "work", then A has one "work" tag.

### F4: See tag counts
`user asks for all tags → sees each tag with how many notes carry it, most used first`

Acceptance criteria:
- Given 2 notes tagged "work" and 1 tagged "home", when the user lists tags, then they see [{tag: "work", count: 2}, {tag: "home", count: 1}].

## Out of scope

- Persistence beyond the in-memory store. Nested tags. Tag colours.

## Open questions

- None.

## Release notes

Notes can now be tagged, filtered by tag, and tags can be renamed across every note at once.
