# Tags: slice plan

- Status: draft
- Spec: docs/specs/tags.md
- Parent: #7
- Cost: $unknown · model sonnet · review sonnet · generated 2026-12-02

```mermaid
flowchart LR
  S1[1 · Tag a note] --> S2[2 · Filter by tag]
  S1 --> S3[3 · Rename a tag]
  S1 --> S4[4 · Tag counts]
```

## Slice 1: Tag a note

- Tracker:
- Depends on: none
- Flow: user adds or removes a tag on a note → sees the note's tags
- Acceptance criteria:
  - F1.1: Given a note, when the user adds the tag "Work", then the note's tags are ["work"] (tags are lowercased and trimmed).
  - F1.2: Given a note tagged "work", when the user adds "work" again, then the note still has one "work" tag.
  - F1.3: Given a note tagged "work", when the user removes "work", then the note has no tags.
- End-to-end test: e2e/tags.e2e.test.js: create a note, add "Work", add "work" again, read it back with one "work" tag, remove it, read it back with none
- Unit tests: F1.1, F1.2, F1.3
- Touches: src/notes.js, src/tags.js (new), test/tags.test.js
- Builds: `addTag`, `removeTag`, the note's `tags` field
- Owner: the maintainer  ·  Shared seams: none
- Not in this slice: filtering, renaming, counts
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 2: Filter the list by tag

- Tracker:
- Depends on: 1
- Flow: user filters the note list by a tag → sees only notes with that tag, most recently updated first
- Acceptance criteria:
  - F2.1: Given notes A (tagged "work") and B (untagged), when the user lists notes with tag "work", then only A is returned.
  - F2.2: Given no note has tag "home", when the user lists notes with tag "home", then the list is empty.
- End-to-end test: e2e/tag-filter.e2e.test.js: tag one of two notes "work", list by "work" and see only it, list by "home" and see none
- Unit tests: F2.1, F2.2
- Touches: src/notes.js (`listNotes({ tag })`), test/notes.test.js
- Builds: the `tag` option of `listNotes`
- Owner: the maintainer  ·  Shared seams: none
- Not in this slice: renaming, counts
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 3: Rename a tag everywhere

- Tracker:
- Depends on: 1
- Flow: user renames a tag → sees every note that had the old tag carry the new one
- Acceptance criteria:
  - F3.1: Given notes A and B tagged "wrk", when the user renames "wrk" to "work", then A and B are tagged "work" and no note is tagged "wrk".
  - F3.2: Given note A tagged "wrk" and "work", when the user renames "wrk" to "work", then A has one "work" tag.
- End-to-end test: e2e/tag-rename.e2e.test.js: tag two notes "wrk", rename to "work", see both carry "work" once and none "wrk"
- Unit tests: F3.1, F3.2
- Touches: src/tags.js (`renameTag`), test/tags.test.js
- Builds: `renameTag`
- Owner: the maintainer  ·  Shared seams: none
- Not in this slice: counts
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 4: See tag counts

- Tracker:
- Depends on: 1
- Flow: user asks for all tags → sees each tag with how many notes carry it, most used first
- Acceptance criteria:
  - F4.1: Given 2 notes tagged "work" and 1 tagged "home", when the user lists tags, then they see [{tag: "work", count: 2}, {tag: "home", count: 1}].
- End-to-end test: e2e/tag-counts.e2e.test.js: tag notes as in F4.1, list tags, see the counts in order
- Unit tests: F4.1
- Touches: src/tags.js (`listTags`), test/tags.test.js
- Builds: `listTags`
- Owner: the maintainer  ·  Shared seams: none
- Not in this slice: nothing
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Criteria coverage

F1.1–F1.3 → slice 1 · F2.1–F2.2 → slice 2 · F3.1–F3.2 → slice 3 · F4.1 → slice 4

## Deployment

Merge only: merging to `main` publishes the package, and no slice needs a manual step.
