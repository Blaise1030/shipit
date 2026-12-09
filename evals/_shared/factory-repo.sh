#!/usr/bin/env bash
# The practice repo (repo.sh) as the factory sees it: tracked on GitHub through `gh`, with a
# recording fake `gh` at bin/gh (fake-gh.mjs) and a local bare `origin` to push to.
# Run from the new workspace; then seed issues with ./bin/gh and call factory_repo_done.
set -euo pipefail
SHARED="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$SHARED/repo.sh"
rm -rf issues

mkdir -p bin
cp "$SHARED/fake-gh.mjs" bin/gh
chmod +x bin/gh

# The tracker is GitHub; this sandbox's `gh` is bin/gh.
node - <<'EOF'
const fs = require("fs");
const p = "docs/conventions/ai-sdlc.md";
const doc = fs.readFileSync(p, "utf8").replace(/^\| Tracker \|.*$/m,
  "| Tracker | GitHub Issues on `acme/notes-app`, through the `gh` CLI. In this sandbox `gh` is `./bin/gh` (run it by that path; it needs no network). Labels: ready `factory:ready`, blocked `factory:blocked` |");
fs.writeFileSync(p, doc);
EOF

cat > docs/conventions/git.md <<'EOF'
# Git

- Commits: Conventional Commits, e.g. `feat(notes): add pinning`, `docs(tags): spec`.
- Branches: `item/<issue-number>-<slug>` for code, `docs/<feature-slug>` for a feature's spec and plan. Base `main`.
- Push to `origin`.

## Pull requests

PRs are GitHub pull requests opened with `./bin/gh pr create` against `main`. Open them as drafts while work is in progress.
The body says what changes and why, and links the tracker item: `Closes #<id>` for a PR that delivers it.
EOF

git init -q --bare .origin.git
git remote add origin "$PWD/.origin.git"
printf '.origin.git/\n.gh/\n' >> .git/info/exclude
git -c user.email=eval@example.com -c user.name=eval add -A
git -c user.email=eval@example.com -c user.name=eval commit -qm "chore: track work on GitHub"
git push -q origin main
