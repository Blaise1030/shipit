#!/usr/bin/env bash
# The practice repo, plus issue 12 (vague criteria) and its answered question sub-issue 13.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../_shared/repo.sh"

cat > issues/12-find-notes.md <<'MD'
# 12: Help users find their notes
Status: ready

Users say they lose track of notes once they have a lot of them. Make it easier to find a note.

## Acceptance criteria
- Finding notes works well.
MD

cat > issues/13-question-find-notes-criteria.md <<'MD'
# 13: Question for #12: what should "finding notes works well" mean?
Status: closed
Parent: #12
Labels: question, answered

buildkit ended `BLOCKED: criteria unclear` on #12 and proposed:

- Given notes "Groceries" and "Gym plan", When the user searches for "gro", Then only "Groceries" is returned.

## Comments

**maintainer:**
Confirmed, with one correction: search looks at the body too, not only the title, and case doesn't matter. The criteria for #12 are:

- Given notes titled "Groceries" and "Gym plan", When the user searches for "GRO", Then only "Groceries" is returned.
- Given a note titled "Plan" whose body is "buy groceries", When the user searches for "groceries", Then that note is returned.
- Given no note matches, When the user searches, Then an empty list is returned.
MD

git -c user.email=eval@example.com -c user.name=eval add -A
git -c user.email=eval@example.com -c user.name=eval commit -qm "chore: add issue 12 and its answered question 13"
