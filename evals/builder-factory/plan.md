# Tags: slice plan

- Status: approved (2026-12-02)
- Spec: docs/specs/tags.md
- Parent: issues/12-tags.md

## Slice 1: Tag a note (F1)
- Tracker: issues/13-tag-note.md
- Depends on: none
- Flow: user adds or removes a tag on a note → sees the note's tags
- End-to-end test: e2e/tags.e2e.test.js: tag a note "Work", see ["work"], remove it, see []
- Unit tests: tags lowercased and trimmed; adding a tag twice keeps one; removing a tag

## Slice 2: Filter the list by tag (F2)
- Tracker: issues/14-filter-by-tag.md
- Depends on: none
- Flow: user filters the note list by a tag → sees only notes with that tag, most recently updated first
- End-to-end test: e2e/tags.e2e.test.js: A tagged "work", B untagged; filter "work" shows A only
- Unit tests: only tagged notes; unknown tag gives an empty list

## Slice 3: Rename a tag everywhere (F3)
- Tracker: issues/15-rename-tag.md
- Depends on: none
- Flow: user renames a tag → sees every note that had the old tag carry the new one
- End-to-end test: e2e/tags.e2e.test.js: A and B tagged "wrk"; rename to "work"; both show "work"
- Unit tests: every note renamed; a note with both tags keeps one

## Slice 4: See tag counts (F4)
- Tracker: issues/16-tag-counts.md
- Depends on: none
- Flow: user asks for all tags → sees each tag with how many notes carry it, most used first
- End-to-end test: e2e/tags.e2e.test.js: 2 notes "work", 1 "home"; counts [work 2, home 1]
- Unit tests: counts per tag; most used first
