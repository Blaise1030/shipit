# Factory UI and graph: slice plan

- Status: approved (2026-12-10)
- Spec: [docs/specs/2026-12-10-factory-ui.md](../specs/2026-12-10-factory-ui.md)
- Parent: <id>

```mermaid
flowchart LR
  S1[1 · Open the UI and see each request (walking skeleton)]
  S2[2 · Clear messages when the UI can't start or the factory restarted]
  S3[3 · See each feature's slices and PRs in the graph]
  S4[4 · Approve or request changes from the Inbox]
  S5[5 · Answer questions, retry blocked runs and see PRs in the Inbox]
  S6[6 · Send a request from the UI]
  S7[7 · See and save settings]
  S8[8 · Saved settings apply without a restart]
  S9[9 · The page stays fast when left open]
  S1 --> S2
  S1 --> S3
  S1 --> S4
  S3 --> S5
  S4 --> S5
  S1 --> S6
  S1 --> S7
  S7 --> S8
  S3 --> S9
```

Waves (each slice waits for its dependencies to merge, per `branching.md`; shipkit's Dispatch runs at most 3 slices at once): **1** → **2, 3, 4, 6, 7** → **5, 8, 9**.

No slice 0: slice 1 is the walking skeleton. It sets up Playwright beside part 1's harness, which already fakes `gh` and `claude`, and makes every test use `ui.port: 0`. Slice 1 carries the token, Host and Origin checks, so no write route (slices 4, 6, 7) ever ships without them. It keeps the bundle-size test (F6.5) from the start because the owner said performance matters. **Rebase hotspots:** `factory/src/api.ts`, `factory/src/graph.ts`, `factory/src/status.ts`, `factory/src/config.ts`, `factory/src/github.ts`, `factory/src/actions.ts`, `factory/ui/src/App.tsx`. **Every slice** touches `factory/`, so each runs `/security-review` before ready-for-review. UI slices record a short demo with `demokit`. End-to-end tests that keep `start` running past 20 s pass `timeoutMs` to the harness.

## Slice 1: Open the UI and see each request (walking skeleton)

- Tracker: <id>
- Depends on: none
- Flow: Owner runs shipit-factory start → opens the printed URL → sees one row per request with its stage, refreshing every 5 seconds
- Acceptance criteria:
  - F1.1: Given a valid `shipit.yml` and a built UI, when `shipit-factory start` starts, then it serves the UI on `127.0.0.1:<ui.port>` (default `4870`) and prints `UI: http://127.0.0.1:<port>/#token=<token>`. The token is 32 random bytes, hex encoded, new on every start.
  - F1.2: Given the server, when anything other than `127.0.0.1` tries to connect, then it can't, because the server listens on `127.0.0.1` only.
  - F1.3: Given an `/api/` request without the header `X-Shipit-Token: <token>`, or with a different token, when it arrives, then the server answers `401` and does nothing.
  - F1.4: Given any request whose `Host` header isn't `127.0.0.1:<port>` or `localhost:<port>`, or that has an `Origin` header other than `http://127.0.0.1:<port>` or `http://localhost:<port>`, when it arrives, then the server answers `403` and does nothing. These checks stop another web page in your browser from reaching the API (DNS rebinding, cross-site requests), even if it got hold of the token.
  - F1.6: Given the page opened from the printed URL, when it loads, then it moves the token from the URL fragment to `sessionStorage`, removes it from the address bar, and sends it on every API call. Opened without a token, the page shows `Open the URL that shipit-factory start printed`.
  - F1.9 (added at planning): Given `ui.port: 0`, when `start` runs, then it listens on a free port and prints that port in the `UI:` line. `ui.port` must be a whole number from 0 to 65535, or config validation rejects it. Tests use `0`, so parallel tests and a running factory never collide.
  - F2.1: Given a request row at any stage, when `GET /api/state` answers, then its feature lane has: request, then each question, then spec and plan, as far as they exist, plus one `next` node. Every question of the request sits in the questions column, whichever stage raised it.
  - F2.3: Given rows in the state, when the Graph tab renders, then each row shows its nodes left to right with their state. A `yourTurn` node shows `Your turn`, and clicking any node opens its GitHub URL in a new tab.
  - F6.1: Given a running factory, when `GET /api/state` is called, then it answers from the state built at the last poll, held in memory, and runs no `gh` command.
  - F6.3: Given the page open, when 5 seconds pass, then it calls `GET /api/state` again and shows the new state.
  - F6.5: Given `npm run build:ui`, when it finishes, then the JavaScript it outputs totals at most 300 KB gzipped, and a test fails the build if it's larger.
- End-to-end test: factory/ui/e2e/open.spec.ts: harness repo with #7 `spec` + `awaitingApproval` and #8 `request` running, `ui.port: 0` → `start` prints the UI URL → Playwright opens it → Graph shows two rows, #7's spec node `Your turn`, #8's request node running; the fake gh moves #8 to `inReview` → within the next refresh the page shows it; an `/api/state` call without the token gets 401, one with `Origin: http://evil.test` gets 403; the `gh` call count doesn't grow with page refreshes
- Unit tests: F1.1, F1.2, F1.3, F1.4, F1.6, F1.9, F2.1, F2.3, F6.1, F6.3, F6.5, one each
- Touches: factory/src/{server,api,graph,status,cli,config}.ts, factory/ui/ (new npm project, with its package-lock.json), factory/package.json (`build:ui`, `prepare`), factory/e2e/harness/ (`ui.port: 0` in every test's shipit.yml; read the port from the `UI:` line), factory/AGENTS.md, docs/conventions/{testing,verification}.md, README.md
- Builds: the `factory/ui/` project (Vite, React, shadcn/ui, Tailwind) and the tab shell; Playwright and its Chromium install (`npx --prefix ui playwright install chromium`, added to `verification.md`); `server.ts` with token, Host and Origin checks; `GET /api/state` with `State.etag` (the hash of the state) in an `ETag` header; `graph.ts` types and `buildState` for the feature lane; `status.ts` returns `CollectedRepo` and exports `waitOf`; `config.ts` accepts and validates `ui.port`; the plain 5-second refresh; the bundle-size test. It adds F6.4's first call (one sub-issue list per request row where `waitOf` returned early); slice 3's test checks the whole budget
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: slice lanes, issue rows, fixed columns, filter and hover (3); port in use, restart and unbuilt UI (2)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 2: Clear messages when the UI can't start or the factory restarted

- Tracker: <id>
- Depends on: 1
- Flow: The port is taken, the UI isn't built, or the factory restarted → the owner is told what to do
- Acceptance criteria:
  - F1.5: Given `ui.port` is in use, when `start` runs, then it exits with code 1 and says `UI port <port> is in use; set ui.port in shipit.yml`, before claiming any issue.
  - F1.7: Given an open page whose token gets `401` (the factory restarted), when the page next calls the API, then it clears the token and shows `The factory restarted: open the URL it printed`.
  - F1.8: Given `factory/ui/dist` is missing, when `start` runs, then it prints `UI not built: run npm install in factory/` instead of the `UI:` line, serves the API but no page, and keeps polling.
- End-to-end test: factory/e2e/ui-start.e2e.test.ts: a port held by another server → `start` exits 1 with the message and claims nothing; `ui/dist` missing → prints `UI not built: run npm install in factory/`, `/api/state` still answers, polls continue; factory/ui/e2e/restart.spec.ts: restart `start` with the page open → page shows `The factory restarted: open the URL it printed`
- Unit tests: F1.5, F1.7, F1.8, one each
- Touches: factory/src/{server,cli}.ts, factory/ui/src/ (401 handling)
- Builds: port-in-use handling before the first claim; serving the API without `dist`; the page's 401 handling
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 3: See each feature's slices and PRs in the graph

- Tracker: <id>
- Depends on: 1
- Flow: Owner opens the Graph tab → sees a tracking feature fan out into one lane per slice, each to its PR
- Acceptance criteria:
  - F2.1a: Given a tracking row with three slices (one merged, one in review, one blocked), when the state is built, then the row has three slice lanes under the plan node: slice `done` → PR `done` → merged `done`; slice `done` → PR `yourTurn` → merged `next`; slice `blocked` → PR `next`.
  - F2.2: Given an issue row, when the state is built, then its nodes are issue → PR → merged.
  - F2.4: Given rows from several repos, when the owner picks a repo in the filter, then only that repo's rows show. By default the graph shows open rows. `Show finished` also shows rows that closed while the factory was running.
  - F2.5: Given a `waiting` node, when the owner hovers it, then it shows its `wait` text exactly as `shipit-factory status` prints it.
  - F2.6 (added at planning): Given a tracking row, when the Graph tab renders, then nodes sit in fixed columns (request, questions, spec, plan, slices, PRs, merged), slice lanes stack under the plan node, and SVG lines connect each edge.
  - F6.4: Given a poll, when the state is built, then it costs at most these `gh` calls beyond what the status step already makes:
    - one sub-issue list per request row whose `waitOf` returned before reading its questions;
    - one linked-PR read (`linkedPr`) per open slice and per issue row in `inReview`.

    Everything else comes from what the poll already read.
- End-to-end test: factory/ui/e2e/graph.spec.ts: tracking #10 with slices #11 (merged), #12 (in review), #13 (blocked), and ready issue #20 in another repo → Graph shows #10 with three slice lanes in the stated states and columns, #20 as an issue row; the repo filter hides the other repo; hovering a waiting node shows its wait text; `gh` calls per poll are within F6.4's budget
- Unit tests: F2.1a, F2.2, F2.4, F2.5, F2.6, F6.4, one each
- Touches: factory/src/{graph,status,github}.ts, factory/ui/src/ (Graph tab)
- Builds: slice lanes and issue rows in `buildState`; `linkedPr` reads per open slice and in-review issue row; closed rows kept in memory; the CSS-grid layout with SVG connectors; the repo filter (from `State.repos`) and `Show finished`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: render memoisation, `304` and hidden-tab pause (9)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 4: Approve or request changes from the Inbox

- Tracker: <id>
- Depends on: 1
- Flow: Owner opens the Inbox → clicks Approve, or types changes and clicks Request changes → the factory applies the label → the item shows pending
- Acceptance criteria:
  - F3.0 (added at planning): Given the state, when the Inbox tab renders, then it lists every `yourTurn` and `blocked` node across repos, oldest issue first by its `createdAt`, each linking to its issue, and no other nodes. It holds no data of its own: the factory's comments on the issue say why it waits.
  - F3.1: Given a spec or plan in `yourTurn`, when the owner clicks **Approve**, then the factory adds `approved` to the issue, and the item shows `Approved`.
  - F3.2: Given a spec or plan in `yourTurn`, when the owner enters a comment and clicks **Request changes**, then the factory first posts the comment on the feature's PR, then adds `changesRequested` to the issue. The PR is the one in the factory's awaiting comment (P2-F5.1), read by `revisePr` when the action runs. It is posted with `gh pr comment <url>`.
  - F3.6: Given **Request changes** or **Answer** with an empty or whitespace-only text, when it's sent, then the API answers `400` and nothing is posted or labelled.
  - F3.7: Given an action whose issue no longer has the labels it needs, when it's sent, then the API answers `409` with the issue's current stage and wait text, and changes nothing. For example, **Approve** on an issue that has lost `awaitingApproval`. The API reads the issue's labels from GitHub before acting.
  - F3.8: Given a comment that posted and a label change that then failed, when the API answers, then it answers `502` with `Comment posted; label not added: <error>`.
    - Each comment the UI posts ends with `<!-- shipit-factory:ui <action> <sha256 of the text, first 12 hex> -->`.
    - Sending the same action with the same text again finds that marker on the target. It then adds the label without posting a second comment.
  - F3.9: Given an action that added a label, when it succeeds, then the factory records it with `noteOwnLabel`. The next claim and `settleGates` then trust it even if GitHub's events feed hasn't caught up. A removed label needs no record: the factory's own login is trusted when the feed shows it.
  - F3.10: Given a successful action, when the page next calls `GET /api/state`, then the acted-on node shows `pending`, with the action's name, and a new `ETag`, until the next poll's state replaces it. The node offers no actions while `pending`.
- End-to-end test: factory/ui/e2e/inbox-approve.spec.ts: #7 spec awaiting approval with its awaiting comment naming PR #9 → Approve → fake gh shows `approved` on #7 and the item shows pending; #8 plan awaiting → Request changes `Tie order?` → PR #9 has one comment with the ui marker and #8 has `changesRequested`; Approve on an issue that lost `awaitingApproval` → 409; fake gh fails the label after the comment → 502, resend → label added and still one comment
- Unit tests: F3.0, F3.1, F3.2, F3.6, F3.7, F3.8, F3.9, F3.10, one each
- Touches: factory/src/{actions,api,github,graph,trust}.ts, factory/e2e/harness/ (fake `gh` learns the PR comment commands it needs), factory/ui/src/ (Inbox tab)
- Builds: `POST /api/actions`; `actions.ts`; `GitHub.issue`; PR comments: first check whether `gh issue comment` and `gh issue view --json comments` accept the PR number (a PR is an issue on GitHub) and, if so, reuse `comment` and `hasCommentWithMarker` instead of adding `commentOnPr` and `prHasCommentWithMarker`; the ui comment marker; `pending` nodes and a new `etag` in the in-memory state
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: PR-in-review items, Answer and Retry (5)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 5: Answer questions, retry blocked runs and see PRs in the Inbox

- Tracker: <id>
- Depends on: 3, 4
- Flow: Owner answers a question, retries a blocked run, or opens a PR in review, from the Inbox
- Acceptance criteria:
  - F3.3: Given an open question, when the owner enters an answer and clicks **Answer**, then the factory first posts the answer as a comment on the question issue, then adds `answered` to it.
  - F3.4: Given a `blocked` issue, when the owner clicks **Retry**, then the factory does what `retryHow` (`blocked.ts`) tells a human to do:
    - for a stage issue, it removes `blocked`;
    - for a ready issue or slice, it adds `ready`, and the claim removes `blocked`.

    The button reads `Retry`, and the item says `Fix what the issue's latest factory comment asks first, if anything`, linking to the issue.
  - F3.5: Given a PR in review, when the Inbox renders, then the item links to the PR and offers no merge button. Merging stays on GitHub.
- End-to-end test: factory/ui/e2e/inbox-answer-retry.spec.ts: question #21 under #20 → Answer `Alphabetic` → #21 has the comment then `answered`; blocked spec #30 → Retry → `blocked` removed; blocked ready issue #31 → Retry → `ready` added; in-review #32 → its item links to its PR and has no merge button; answer and retry adds are recorded with `noteOwnLabel` (no untrusted-label comment when the fake events feed lags)
- Unit tests: F3.3, F3.4, F3.5, one each
- Touches: factory/src/{actions,graph}.ts, factory/ui/src/ (Inbox tab)
- Builds: the answer and retry actions, reusing `comment` and `hasCommentWithMarker`; each blocked node's `retry` kind from `retryHow`'s rule; review items
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 6: Send a request from the UI

- Tracker: <id>
- Depends on: 1
- Flow: Owner fills in New request → sees the new issue's link, and on the next poll its row in the graph
- Acceptance criteria:
  - F4.1: Given the form, when it opens, then **Repo** lists the repos in `shipit.yml`. **Build model** is a text field:
    - empty means the repo's default;
    - it suggests `opus`, `sonnet`, `haiku` and every model name already in `shipit.yml`.
  - F4.2: Given a repo, a title and text, when the owner submits, then the UI sends `POST /api/requests`. That calls `submitRequest` (P2 `intake.ts`), and the UI shows the new issue's number and link.
  - F4.3: Given a build model that fails P1-F1.4's name check, or an empty title or text, when it's posted, then the API answers `400` naming the field, and no issue is created.
  - F4.4: Given a repo that `submitRequest` refuses, for example one with missing labels, when the owner submits, then the API answers `422` with its reason, the UI shows the reason word for word, and no issue is created.
- End-to-end test: factory/ui/e2e/new-request.spec.ts: pick repo, title `Tags`, text, build model `sonnet` → fake gh has the issue with `request` and `Models: build sonnet`, page shows its link; model `bad model!` → 400 naming the field; repo with missing labels → its reason shown, no issue
- Unit tests: F4.1, F4.2, F4.3, F4.4, one each
- Touches: factory/src/api.ts, factory/ui/src/ (New request tab)
- Builds: `POST /api/requests` over `submitRequest`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 7: See and save settings

- Tracker: <id>
- Depends on: 1
- Flow: Owner opens Settings → changes concurrency or a model → saves → shipit.yml changes and nothing else in it does
- Acceptance criteria:
  - F5.1: Given the Settings tab, when it opens, then it shows each setting with its current value.
  - F5.2: Given valid changes, when the owner saves, then the UI sends all the settings in `PUT /api/settings`. The factory writes only the values that differ into `shipit.yml`, keeping comments, key order and every other field.
  - F5.3: Given changes that config validation (`validate`, `duplicateLabels`) would reject, when saved, then the API answers `400` with each error by field path, and the file is unchanged.
  - F5.7: Given `labels`, `worktreeRoot`, `logDir`, `allowedTools` or `ui`, when Settings renders, then they aren't shown.
- End-to-end test: factory/ui/e2e/settings.spec.ts: shipit.yml with comments → Settings shows its values and no labels/worktreeRoot/logDir/allowedTools/ui → set concurrency 1 and models.review `opus`, save → the file differs only in those two values, comments kept; concurrency 0 → 400 naming `concurrency`, file unchanged
- Unit tests: F5.1, F5.2, F5.3, F5.7, one each
- Touches: factory/src/{settings,api,config}.ts, factory/ui/src/ (Settings tab)
- Builds: `GET`/`PUT /api/settings`; `settings.ts` with yaml `Document`, written to a temp file and renamed so a reader never sees half a file; `validate` and `duplicateLabels` exported
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: applying them while running (8)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 8: Saved settings apply without a restart

- Tracker: <id>
- Depends on: 7
- Flow: Owner saves a change, or edits shipit.yml by hand → the next poll uses it; a busy repo can't be removed or moved
- Acceptance criteria:
  - F5.4: Given a saved change, when the next poll starts, then it uses the new values without a restart.
    - A lower `concurrency` doesn't stop running runs; it only stops new claims until fewer are running.
    - A new `pollIntervalSeconds` applies from the next wait between polls.
  - F5.5: Given a repo removed, or its `path` changed, in Settings while it has an issue labelled `building` or `inReview`, when saved, then the API answers `400` with `<repo> has running or in-review issues; change it when they're done`, and the file is unchanged. Otherwise cleanup would run git against a clone that doesn't own those worktrees.
  - F5.6: Given a hand edit to `shipit.yml` while the factory runs, when the next poll starts, then:
    - If the file is valid, it applies the changed settings and logs once, for each other changed field, `<field> changed: restart to apply`.
    - If the file is invalid, it keeps the current config and logs each error once.
- End-to-end test: factory/e2e/settings-reload.e2e.test.ts: concurrency 1 with one run going and two ready issues → PUT concurrency 2 → next poll claims one more, the running run untouched; hand edit of `labels.ready` → logs `labels changed: restart to apply`, the old label still used; remove a repo with an `inReview` issue → 400, file unchanged
- Unit tests: F5.4, F5.5, F5.6, one each
- Touches: factory/src/{poll,settings,config}.ts
- Builds: mtime check at each poll's start; applying only Settings fields; the busy-repo check, read from the in-memory state's rows (no extra `gh` call)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 9: The page stays fast when left open

- Tracker: <id>
- Depends on: 3
- Flow: Owner leaves the UI open → refreshes cost almost nothing, stop while the tab is hidden, and re-render only what changed
- Acceptance criteria:
  - F6.2: Given an unchanged state, when the page calls `GET /api/state` with the `ETag` it last got, then the API answers `304` with no body.
  - F6.6: Given the Graph tab with 100 rows, when the state changes in only one row, then only that row re-renders. Rows are memoised by row id and the row's own fingerprint, and a unit test counts renders to check this.
  - F6.7 (added at planning): Given the page open, when the tab is hidden, then it makes no `GET /api/state` calls, and it calls once as soon as the tab is shown again.
- End-to-end test: factory/ui/e2e/fast.spec.ts: page open, no change → the refresh gets 304; tab hidden (Playwright's clock moved 15 s) → no `/api/state` calls, then one on show. F6.6 is proved by its unit test that counts renders, so no counter ships in the bundle
- Unit tests: F6.2, F6.6, F6.7, one each
- Touches: factory/src/api.ts, factory/ui/src/ (data hook, Graph rows)
- Builds: `If-None-Match` → `304`; the visibility-aware refresh; rows memoised by id and fingerprint
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Coverage

| Criterion | Slice |
|---|---|
| F1.1 | 1 |
| F1.2 | 1 |
| F1.3 | 1 |
| F1.4 | 1 |
| F1.5 | 2 |
| F1.6 | 1 |
| F1.7 | 2 |
| F1.8 | 2 |
| F1.9 | 1 |
| F2.1 | 1 |
| F2.1a | 3 |
| F2.2 | 3 |
| F2.3 | 1 |
| F2.4 | 3 |
| F2.5 | 3 |
| F2.6 | 3 |
| F3.0 | 4 |
| F3.1 | 4 |
| F3.2 | 4 |
| F3.3 | 5 |
| F3.4 | 5 |
| F3.5 | 5 |
| F3.6 | 4 |
| F3.7 | 4 |
| F3.8 | 4 |
| F3.9 | 4 |
| F3.10 | 4 |
| F4.1 | 6 |
| F4.2 | 6 |
| F4.3 | 6 |
| F4.4 | 6 |
| F5.1 | 7 |
| F5.2 | 7 |
| F5.3 | 7 |
| F5.4 | 8 |
| F5.5 | 8 |
| F5.6 | 8 |
| F5.7 | 7 |
| F6.1 | 1 |
| F6.2 | 9 |
| F6.3 | 1 |
| F6.4 | 3 |
| F6.5 | 1 |
| F6.6 | 9 |
| F6.7 | 9 |

## Deployment

- Tracker: <id> · Blocked by: every slice item · Deployed by: the owner, ticking each step

Merging to `main` deploys the plugin (`ai-sdlc.md`), but the factory runs from a local clone, so it needs these steps. Picking up a slice early, between merges, is the same steps 1–2, outside this item.

1. [ ] With no run active (`shipit-factory status`), `git pull`, then `npm install` in `factory/`; its `prepare` script builds the UI (slice 1). ⚠️ confirm Blaise1030
2. [ ] If port 4870 is taken on your machine, set `ui.port` in `~/.shipit/shipit.yml`, then restart the factory (slice 2 refuses to start on a taken port). ⚠️ confirm Blaise1030
3. [ ] Release: a `chore:` commit bumps `.claude-plugin/plugin.json` (minor), per `ai-sdlc.md` § Release.
4. [ ] Check after deploy: open the printed `UI:` link, send a small request from New request, and watch its row reach `in-review`. ⚠️ confirm Blaise1030
