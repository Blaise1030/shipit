#!/usr/bin/env bash
# Builds a tiny project in the current directory for the kit evals.
# Usage: repo.sh [--no-sdlc | --plain]
#   (default)  a repo after `/shipkit init`: conventions doc, routing line and slicing rules
#   --no-sdlc  leaves out the SDLC conventions doc (docs/conventions/ai-sdlc.md)
#   --plain    a typical repo: a short AGENTS.md and no process docs at all. Use it for
#              baselines, so the no-plugin arm doesn't get shipit's conventions for free.
set -euo pipefail

MODE="${1:-}"
mkdir -p src test e2e issues
[[ "$MODE" == --plain ]] || mkdir -p docs/conventions docs/specs docs/plans

cat > package.json <<'EOF'
{
  "name": "notes-app",
  "private": true,
  "type": "module",
  "scripts": { "test": "node --test test/*.test.js", "e2e": "node --test e2e/*.e2e.test.js" }
}
EOF

cat > src/notes.js <<'EOF'
const notes = new Map();
let nextId = 1;

export function createNote(title, body = "") {
  if (!title) throw new Error("title is required");
  const note = { id: nextId++, title, body, updatedAt: Date.now() };
  notes.set(note.id, note);
  return note;
}

export function getNote(id) {
  return notes.get(id) ?? null;
}

export function saveNote(id, changes) {
  const note = notes.get(id);
  if (!note) throw new Error("not found");
  Object.assign(note, changes, { updatedAt: Date.now() });
  return note;
}

export function listNotes() {
  return [...notes.values()];
}
EOF

cat > src/text.js <<'EOF'
export function slugify(text) {
  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
EOF

cat > test/notes.test.js <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote, getNote } from "../src/notes.js";

test("a created note can be read back by id", () => {
  const note = createNote("Groceries");
  assert.equal(getNote(note.id).title, "Groceries");
});
EOF

cat > test/text.test.js <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/text.js";

test("slugify lowercases and joins words with dashes", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});
EOF

cat > e2e/notes.e2e.test.js <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote, saveNote, listNotes } from "../src/notes.js";

test("a user creates a note, edits it and sees it in the list", () => {
  const n = createNote("Draft");
  saveNote(n.id, { body: "hello" });
  assert.ok(listNotes().some((x) => x.id === n.id && x.body === "hello"));
});
EOF

cat > AGENTS.md <<'EOF'
# notes-app

Tiny notes library. Node 18+, no dependencies.

- Tests: `npm test` (unit, `test/`), `npm run e2e` (end-to-end, `e2e/`).
- How work goes from idea to PR: [docs/conventions/ai-sdlc.md](docs/conventions/ai-sdlc.md). Read it before starting feature work.

Feature work, or anything bigger than one PR: use the `shipkit` skill before planning or writing code.
One ready issue or task: use `buildkit`. Rules: [docs/conventions/ai-sdlc.md](docs/conventions/ai-sdlc.md).

## How to work

- **Research first.** Find facts in the code, docs, history and tools yourself. Never ask a human what you can look up.
- **Ask only for decisions.** Number each question and give your recommended answer, so "yes" accepts it. Ask everything answerable now in one round.
- **Decide from evidence.** Claim only what you ran or read in this session. Rank options with a recommendation and a reason.
- **Get fresh eyes.** Before a human sees your work, a reviewer without your context reads it. Findings are claims to verify, not orders.
- **Make it easy to approve.** Lead with the decision and the behaviour change. Detail stays on disk; on revisions, show the delta.
EOF
if [[ "$MODE" == --plain ]]; then
cat > AGENTS.md <<'EOF'
# notes-app

Tiny notes library. Node 18+, no dependencies.

- Tests: `npm test` (unit, `test/`), `npm run e2e` (end-to-end, `e2e/`).
- Issues live in `issues/`, one markdown file each.
EOF
fi
cp AGENTS.md CLAUDE.md

if [[ "$MODE" != --plain ]]; then

cat > docs/conventions/git.md <<'EOF'
# Git

- Commits: Conventional Commits, e.g. `feat(notes): add pinning`.
- Branches: `item/<issue-number>-<slug>`, from `main`.

## Pull requests

There is no remote in this sandbox. "Open a PR" means: write the PR body to `.pr/<issue-number>.md` (for example `.pr/7.md`) with a title line, a summary, the test output, and `Fixes issues/<file>`. A PR for docs only (a spec or plan) goes in `.pr/docs-<feature-slug>.md`.

- Request review: add the line `Labels: needs-review` at the top of the PR file.
EOF

cat > docs/conventions/verification.md <<'EOF'
# Verification

Before a PR: `npm test` and `npm run e2e` must pass. In the PR, paste:

1. the output of the run where the new test failed, before the fix, and
2. the final passing output of `npm test` and `npm run e2e`.

If `npm` itself can't run, run the same `node --test` commands from `package.json` and say so.
EOF

cat > docs/conventions/testing.md <<'EOF'
# Testing

- Unit tests: `test/<module>.test.js`, using `node:test`.
- End-to-end tests: `e2e/<feature>.e2e.test.js`, one per user-visible outcome.
EOF

if [[ "$MODE" != --no-sdlc ]]; then
cat > docs/conventions/ai-sdlc.md <<'EOF'
# AI SDLC

How agent-driven work goes from idea to PR in this repo. This doc holds the rules.

## Project rules

| Rule | Here |
|---|---|
| Tracker | Markdown files in `issues/` (one file per item). Ready: `Status: ready`. Blocked: `Status: blocked` plus a `Blocker:` line |
| Specs | `docs/specs/<feature-slug>.md` |
| Plans | `docs/plans/<feature-slug>.md` (same slug as its spec) |
| Demos | not needed (no UI) |
| Trial log | `docs/trial-log.md` |
| Cost recording | on each gate artifact + trial log |
| Integration: branch names, base, building on unmerged work | [git.md](git.md). Build on an unmerged branch by basing on it |
| Commit and PR format, requesting review | [git.md](git.md) |
| Required checks | [verification.md](verification.md) |
| Tests and end-to-end location | [testing.md](testing.md) |
| Owners and shared seams | One owner (the maintainer). No shared seams |
| Fresh-eyes review | `elephant-goldfish-review` |
| Code review, security review | a fresh subagent reviewing the diff |
| Release checklist | `npm test && npm run e2e` on `main` |
| Deployment | Merging to `main` publishes the package. Nothing is deployed by hand |

## How work is sliced

These hold for any work bigger than one PR, whether or not the `shipkit` skill is loaded.

- No code before the spec is approved 🧑.
- Slice by user-visible flow, never by layer. No "foundation", "types", "contract", "integration" or "e2e-only" slices.
- Slice 1 is the walking skeleton: the thinnest end-to-end version of the main flow.
- Each slice ships with the test that proves its flow end to end.
- Dependencies are slice ids, listed only when a flow really needs the other slice. Independent slices run in parallel.
EOF
fi
fi

cat > issues/7-pin-notes.md <<'EOF'
# 7: Pin notes to the top of the list
Status: ready

Users want important notes to stay at the top.

## Acceptance criteria
- Given notes A (unpinned) and B (pinned), When the list is shown, Then B comes before A.
- Given a pinned note, When it is unpinned, Then it returns to its normal position (most recently updated first).
EOF

git init -q -b main
git -c user.email=eval@example.com -c user.name=eval add -A
git -c user.email=eval@example.com -c user.name=eval commit -qm "chore: initial notes-app"
