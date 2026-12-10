# Factory: add repos from GitHub: slice plan

- Status: approved (2026-12-10)
- Spec: [docs/specs/2026-12-10-factory-repos.md](../specs/2026-12-10-factory-repos.md)
- Parent: #112

```mermaid
flowchart LR
  S1[1 · Add a repo from your GitHub list (walking skeleton)]
  S2[2 · Find the clone, add unlisted repos]
  S3[3 · Create missing labels]
  S4[4 · Stop watching]
  S5[5 · New request lists a new repo at once]
  S1 --> S2
  S1 --> S3
  S1 --> S4
  S1 --> S5
```

Waves: **1** → **2, 3, 4, 5** (independent of each other; they share `repos.ts`, `api.ts` and the Repos tab, so they are dispatched at most 3 at once and merged one at a time, the later ones rebasing). Slice 1 is the walking skeleton: open the Repos tab, search your GitHub repos, add one with a typed folder, see it checked and listed. Terms (`live`, state, `checkRepo`, `busyRepos`) are as in the spec's Terms.

## Slice 1: Add a repo from your GitHub list (walking skeleton)

- Tracker: #113
- Depends on: none
- Flow: Owner opens the Repos tab → searches their GitHub repos → clicks Add → types the clone's folder → Confirm → the repo is in `shipit.yml` and shows its checked state
- Acceptance criteria:
  - F1.1: Watching lists each repo in `shipit.yml` with its state (`waiting for the next poll` before any check), sorted by `owner/name`.
  - F1.2: Your repositories lists the login's and its organisations' repos (orgs via `gh api user/orgs --paginate`; `gh repo list <owner> --limit 1000`), unwatched and not archived, most recently pushed first, with `pushed <n> ago` and Add.
  - F1.3a: the search box narrows the list in the page, with no request per keystroke.
  - F1.4: a `gh` failure answers `502` with its message and the tab shows it in place of the second list only; a cut at 1,000 is noted.
  - F2.1: Add opens an inline form (no dialog) for the local folder, with Confirm and Cancel. (Prefill from a found clone is slice 2; here it starts empty.) The Repos tab reads the watched list and kept states from `GET /api/repos`' state half in a minimal form (`github`, `path`, state); `live` and New request's use of it are slice 5, so New request still reads `State.repos` and lists a new repo after the next poll.
  - F2.3: `cloneOrigin(path)` runs `git -C <path> config --get remote.origin.url` (fixed argv, 2-second timeout) and normalises https and ssh URLs, with or without `.git`, any case, to `owner/name`.
  - F2.4: `POST /api/repos` checks in order: the `owner/name` shape (no leading `-`), `gh repo view`, not already watched, an absolute readable folder, `cloneOrigin` equals the repo; a failure answers `400` naming the field (`502` for a `gh` failure) and `shipit.yml` is unchanged. Settings `PUT` is unchanged.
  - F2.5, F2.5a, F2.5b: a passing add reads then writes the settings synchronously (comments kept), answers `201`, runs `checkRepo` for it and keeps the structured state, and the repo isn't live until the next poll (its row says `waiting for the next poll`).
  - F4.1a: `GET /api/github/repos`, `GET /api/repos` and `POST /api/repos` need the token and pass the `Host` and `Origin` checks.
  - F4.2: an added repo is gated by the existing trust check; no new path to a run.
  - F4.3: `GET /api/state` still runs no `gh`; the exceptions are named in the `api.ts` header and P3-F6.1.
- End-to-end test: factory/ui/e2e/repos.spec.ts: the fake `gh` extended with `repo list`, `api user`, `api user/orgs`, `repo view` → open Repos → the harness repo is watched, two others are listed → search narrows → Add one with its folder → `shipit.yml` has it with its comments intact and the row shows its state; an issue on the added repo whose `ready` label was added by a user without write access is not claimed after the next poll (F4.2); a folder whose `origin` is another repo is refused 400 and the file is unchanged; a failing `gh repo list` shows its message and Watching still renders; a request without the token gets 401 and one with `Origin: http://evil.test` gets 403; `--help` as `github` gets 400 with no `gh` call.
- Unit tests: F1.1, F1.2, F1.3a, F1.4, F2.1 (UI: inline form, no dialog, Confirm and Cancel, empty by default), F2.3 (each URL shape), F2.4 (each check), F2.5, F2.5a, F2.5b, F4.1a, F4.3, one each
- Touches: factory/src/{repos,api,server,github,settings,repoHealth,graph}.ts, factory/ui/src/ (Repos tab, New request's repo list, `App.tsx`; shadcn `input`, `button`, `card`, `badge` as shipped), factory/e2e/harness/ (fake `gh`), factory/AGENTS.md
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: finding the clone and unlisted repos (2), Create labels (3), Stop watching (4), New request seeing a new repo at once and the `live` flag (5)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (`build:ui` within 300 KB gzipped), `/security-review` has run, and the PR links this item

## Slice 2: Find the clone, add repos not in the list

- Tracker: #114
- Depends on: 1
- Flow: Owner clicks Add and the folder is already filled in; for a repo the list doesn't show, they type `owner/name` and add it
- Acceptance criteria:
  - F2.2: Add prefills the folder when exactly one clone is found, searching only the watched repos' parent folders and `~/Developer`, one level deep, at most 100 folders, 8 `git` calls at a time, at most 3 candidates, and lists no other folder to the browser.
  - F1.3b: text that is an exact `owner/name` not in the list offers `Add <owner/name>`, which `POST /api/repos` checks with `gh repo view`.
- End-to-end test: factory/ui/e2e/repos-clone.spec.ts: a repo whose clone is in `~/Developer` (a temp home) → Add shows the folder prefilled; two clones → no prefill; an unlisted `owner/name` typed → offered, added, listed.
- Unit tests: F2.2 (scope, cap, no other folder), F1.3b, one each
- Touches: factory/src/{repos,api}.ts, factory/ui/src/ (Repos tab)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 3: Create a repo's missing labels

- Tracker: #115
- Depends on: 1
- Flow: A repo shows `missing labels` → the owner clicks Create labels → the labels exist and the row shows its new state
- Acceptance criteria:
  - F2.6: Create labels creates only that repo's missing labels (`createMissingLabels` gets a one-repo form), shows each name created, then runs `checkRepo` again so the row shows its new state.
- End-to-end test: factory/ui/e2e/repos-labels.spec.ts: a watched repo missing two labels → Create labels → each name shown, the fake `gh` got exactly those creations and none in another repo, and the row's state changes.
- Unit tests: F2.6 (one repo only, re-check), one each
- Touches: factory/src/{repos,api,repoHealth}.ts, factory/ui/src/ (Repos tab)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 4: Stop watching a repo

- Tracker: #116
- Depends on: 1
- Flow: Owner clicks Stop watching on a repo → it leaves `shipit.yml` and the list; with work in flight it is refused
- Acceptance criteria:
  - F3.1: Stop watching (a button) calls `DELETE /api/repos/<owner>/<name>` (malformed answers `400`), which removes the repo through the same synchronous read and write; its issues, labels and worktrees are untouched.
  - F3.2: a repo with `building` or `inReview` issues or an active run (as of the last poll) answers `409` with the reason and nothing changes.
  - F3.3: the Settings tab re-reads `GET /api/settings` each time it opens.
  - F4.1b: `DELETE /api/repos/...` needs the token and passes the `Host` and `Origin` checks.
- End-to-end test: factory/ui/e2e/repos-stop.spec.ts: Stop watching a repo → gone from `shipit.yml` and the list; with an `inReview` issue it answers 409 and the file is unchanged; Settings opened after an Add or Stop shows the current repos; a request without the token gets 401 and a bad `Origin` 403.
- Unit tests: F3.1, F3.2, F3.3, F4.1b, one each
- Touches: factory/src/{repos,api}.ts, factory/ui/src/ (Repos tab, Settings re-read)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 5: New request lists a new repo at once

- Tracker: #117
- Depends on: 1
- Flow: Owner adds a repo → opens New request → sees it listed, disabled with `Available after the next poll`, then selectable after the poll
- Acceptance criteria:
  - F1.5: `GET /api/repos` returns `github`, `path`, state and `live` with no `gh` call; New request reads it instead of `State.repos` and shows a non-live repo disabled with `Available after the next poll`.
- End-to-end test: factory/ui/e2e/repos-live.spec.ts: add a repo → New request lists it disabled → after the next poll it is selectable and a request for it creates its issue.
- Unit tests: F1.5 (the route makes no `gh` call; the form's disabled state), one each
- Touches: factory/src/{repos,api}.ts, factory/ui/src/ (New request)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Definition of done
Every criterion has a passing test, the end-to-end test passes, the required checks are green (`docs/conventions/verification.md`), `/security-review` has run, and the PR says `Closes #<this issue>`.

## Coverage

| Criterion | Slice |
|---|---|
| F1.1, F1.2, F1.3a, F1.4, F2.1, F2.3, F2.4, F2.5, F2.5a, F2.5b, F4.1a, F4.2, F4.3 | 1 |
| F2.2, F1.3b | 2 |
| F2.6 | 3 |
| F3.1–F3.3, F4.1b | 4 |
| F1.5 | 5 |

## Deployment
Merging to `main` is the deploy for the plugin, but the factory runs from a local clone: after the last slice merges, with no run active, `git pull`, `npm install` in `factory/`, restart the factory. No deployment item is filed; the owner restarts the daemon.
