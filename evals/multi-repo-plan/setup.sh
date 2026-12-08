#!/usr/bin/env bash
# A hub repo (specs, plans, issues) plus two product repos under repos/.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
G="git -c user.email=eval@example.com -c user.name=eval"

mkdir -p docs/conventions docs/specs docs/plans docs/contract issues repos/notes-api repos/notes-web

# ---- notes-api: Express-style API with SQL migrations, deployed by hand
( cd repos/notes-api
  mkdir -p src migrations test e2e docs/conventions
  cat > package.json <<'EOF'
{ "name": "notes-api", "private": true, "type": "module",
  "scripts": { "test": "node --test test/*.test.js", "e2e": "node --test e2e/*.e2e.test.js", "migrate": "node migrations/run.js" } }
EOF
  cat > src/routes.js <<'EOF'
// GET /notes/:id -> { id, title, body, updatedAt }
export const routes = { "GET /notes/:id": (db, id) => db.notes.get(id) ?? null };
EOF
  cat > migrations/001_notes.sql <<'EOF'
CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT, updated_at INTEGER);
EOF
  cat > migrations/run.js <<'EOF'
// Applies migrations/*.sql in name order, once each.
import { readdirSync } from "node:fs";
for (const f of readdirSync(new URL(".", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) console.log("apply", f);
EOF
  printf 'deploy-api: ## deploy the API to production (after `npm run migrate`)\n\t@echo "deploying notes-api"\n' > Makefile
  cat > test/routes.test.js <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { routes } from "../src/routes.js";
test("GET /notes/:id returns null for a missing note", () => {
  assert.equal(routes["GET /notes/:id"]({ notes: new Map() }, 1), null);
});
EOF
  cat > e2e/notes.e2e.test.js <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { routes } from "../src/routes.js";
test("a client reads a note over GET /notes/:id", () => {
  const db = { notes: new Map([[1, { id: 1, title: "Hi", body: "there" }]]) };
  assert.equal(routes["GET /notes/:id"](db, 1).title, "Hi");
});
EOF
  cat > AGENTS.md <<'EOF'
# notes-api
HTTP API for notes. Routes in `src/routes.js`, SQL migrations in `migrations/` (applied with `npm run migrate`).
Tests: `npm test`, `npm run e2e`. Rules: [docs/conventions/ai-sdlc.md](docs/conventions/ai-sdlc.md).
EOF
  cp AGENTS.md CLAUDE.md
  cat > docs/conventions/ai-sdlc.md <<'EOF'
# AI SDLC (notes-api)
| Rule | Here |
|---|---|
| Integration | Branch `item/<issue>-<slug>` from `main`, PR to `main` |
| Required checks | `npm test` and `npm run e2e` |
| Tests | unit `test/`, end-to-end `e2e/` (HTTP level) |
| Deployment | Not on merge. Apply migrations with `npm run migrate`, then deploy with `make deploy-api` |
EOF
  git init -q -b main && $G add -A && $G commit -qm "chore: notes-api" )

# ---- notes-web: client, deployed on merge
( cd repos/notes-web
  mkdir -p src test e2e docs/conventions
  cat > package.json <<'EOF'
{ "name": "notes-web", "private": true, "type": "module",
  "scripts": { "test": "node --test test/*.test.js", "e2e": "node --test e2e/*.e2e.test.js" } }
EOF
  cat > src/NotePage.js <<'EOF'
// Renders a note fetched from notes-api GET /notes/:id
export function NotePage(note) { return `<h1>${note.title}</h1><p>${note.body}</p>`; }
EOF
  cat > src/flags.js <<'EOF'
// Feature flags, read at runtime from the config service. Flip one in production with `make flag NAME=<name> ON=1`.
export const flags = {};
EOF
  printf 'flag: ## flip a feature flag in production: make flag NAME=<name> ON=1\n\t@echo "flag $(NAME)=$(ON)"\n' > Makefile
  cat > test/NotePage.test.js <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { NotePage } from "../src/NotePage.js";
test("NotePage shows the title", () => {
  assert.match(NotePage({ title: "Hi", body: "" }), /Hi/);
});
EOF
  cat > e2e/note.e2e.test.js <<'EOF'
import { test } from "node:test";
import assert from "node:assert/strict";
import { NotePage } from "../src/NotePage.js";
test("a user opens a note and sees its title and body", () => {
  const html = NotePage({ title: "Hi", body: "there" });
  assert.match(html, /Hi/);
  assert.match(html, /there/);
});
EOF
  cat > AGENTS.md <<'EOF'
# notes-web
Web client for notes. Calls notes-api. Feature flags in `src/flags.js`.
Tests: `npm test`, `npm run e2e`. Rules: [docs/conventions/ai-sdlc.md](docs/conventions/ai-sdlc.md).
EOF
  cp AGENTS.md CLAUDE.md
  cat > docs/conventions/ai-sdlc.md <<'EOF'
# AI SDLC (notes-web)
| Rule | Here |
|---|---|
| Integration | Branch `item/<issue>-<slug>` from `main`, PR to `main` |
| Required checks | `npm test` and `npm run e2e` |
| Tests | unit `test/`, end-to-end `e2e/` (browser level) |
| Deployment | Merging to `main` deploys the site. New user-facing features ship behind a flag in `src/flags.js` |
EOF
  git init -q -b main && $G add -A && $G commit -qm "chore: notes-web" )

# ---- hub: the workspace doc, specs, plans and the one tracker
cat > AGENTS.md <<'EOF'
# notes workspace
Hub for the notes product: specs, plans and issues for work across `repos/notes-api` and `repos/notes-web`.

Feature work, or anything bigger than one PR: use the `shipkit` skill before planning or writing code.
One ready issue or task: use `buildkit`. Rules: [docs/conventions/ai-sdlc.md](docs/conventions/ai-sdlc.md).
EOF
cp AGENTS.md CLAUDE.md
cat > docs/conventions/ai-sdlc.md <<'EOF'
# AI SDLC (notes workspace)

## Project rules

| Rule | Here |
|---|---|
| Tracker | Markdown files in `issues/` of this hub, one per item, with a `Labels:` line. Ready: `Status: ready`. Blocked: `Status: blocked` plus a `Blocker:` line. Sub-items name their parent with `Parent: <file>` |
| Specs | `docs/specs/<feature-slug>.md` |
| Plans | `docs/plans/<feature-slug>.md` |
| Trial log | `docs/trial-log.md` |
| Cost recording | on each gate artifact + trial log |
| Integration, checks, tests | each repo's own SDLC doc |
| PRs | No remote in this sandbox: a PR is a file `.pr/<issue>.md` in the repo it changes. A docs PR in the hub goes in `.pr/docs-<feature-slug>.md` |
| Fresh-eyes review | `elephant-goldfish-review` |
| Release checklist | each repo's checks on `main` |
| Deployment | Each repo's own Deployment rule applies. Across repos, a repo goes live only after every repo it calls is live |

## How work is sliced

- No code before the spec is approved 🧑.
- Slice by user-visible flow, never by layer or by repo.
- Each slice ships with the test that proves its flow end to end.

## Workspace

| Rule | Here |
|---|---|
| Tracker and repo labels | the hub's `issues/` · repo label: `repo:<name>` |
| Contract | `docs/contract/<feature-slug>.md` in the hub. notes-api owns routes and payloads |
| Cross-repo order | notes-web builds against an API change only once its notes-api PR is merged |

| Repo | Purpose | Clone | SDLC doc | Owner | Label |
|---|---|---|---|---|---|
| notes-api | HTTP API and database | `repos/notes-api` | `repos/notes-api/docs/conventions/ai-sdlc.md` | backend | `repo:notes-api` |
| notes-web | Web client | `repos/notes-web` | `repos/notes-web/docs/conventions/ai-sdlc.md` | frontend | `repo:notes-web` |
EOF
cp "$HERE/../_shared/fixtures/sharing-spec.md" docs/specs/sharing.md
touch docs/plans/.gitkeep docs/contract/.gitkeep issues/.gitkeep
printf 'repos/\n.pr/\n' > .gitignore
git init -q -b main && $G add -A && $G commit -qm "docs: workspace and approved sharing spec"
