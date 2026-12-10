# Factory UI and graph

- Status: approved (2026-12-10)
- Tracker: none yet (the plan creates the parent issue)
- Areas: `factory/src/` (`cli.ts`, `config.ts`, `poll.ts`, `status.ts`, `github.ts`, NEW `server.ts`, `api.ts`, `graph.ts`, `actions.ts`, `settings.ts`), NEW `factory/ui/` (its own npm project: Vite, React, shadcn/ui, Tailwind), `factory/package.json`, `factory/AGENTS.md`, `docs/conventions/testing.md`, `docs/conventions/verification.md`, `README.md`
- Part 3 of 3. Part 1 ([factory-loop](2026-12-10-factory-loop.md)) builds `ready` issues; part 2 ([factory-intake](2026-12-10-factory-intake.md)) takes requests through questions, spec, plan and sub-issues. Ids written **P1-F…** and **P2-F…** refer to their flows. Label names are the role names from `shipit.yml` § `labels`. "Gate", "stage" and "open question" are as in [P2 § The stages](2026-12-10-factory-intake.md#the-stages).

## Problem

Driving the factory today means GitHub and a terminal:
- You send a request with `shipit-factory request`.
- You approve a spec or plan, request changes, answer a question or retry a blocked run by adding or removing the right label on the right issue by hand.
- You change models or the queue by editing `~/.shipit/shipit.yml` and restarting, because config is read once at start (P1 Approach).

`shipit-factory status` prints each request's stage and what it waits for (P2-F12.1). But it can't show where a feature's slices and PRs are, or what comes next. Nothing lists what is waiting on you across repos.

## Flows

### F1: Open the UI
`owner runs shipit-factory start → it prints a local URL → owner opens it and sees the dashboard`

- F1.1: Given a valid `shipit.yml` and a built UI, when `shipit-factory start` starts, then it serves the UI on `127.0.0.1:<ui.port>` (default `4870`) and prints `UI: http://127.0.0.1:<port>/#token=<token>`. The token is 32 random bytes, hex encoded, new on every start.
- F1.2: Given the server, when anything other than `127.0.0.1` tries to connect, then it can't, because the server listens on `127.0.0.1` only.
- F1.3: Given an `/api/` request without the header `X-Shipit-Token: <token>`, or with a different token, when it arrives, then the server answers `401` and does nothing.
- F1.4: Given any request whose `Host` header isn't `127.0.0.1:<port>` or `localhost:<port>`, or that has an `Origin` header other than `http://127.0.0.1:<port>` or `http://localhost:<port>`, when it arrives, then the server answers `403` and does nothing. These checks stop another web page in your browser from reaching the API (DNS rebinding, cross-site requests), even if it got hold of the token.
- F1.5: Given `ui.port` is in use, when `start` runs, then it exits with code 1 and says `UI port <port> is in use; set ui.port in shipit.yml`, before claiming any issue.
- F1.6: Given the page opened from the printed URL, when it loads, then it moves the token from the URL fragment to `sessionStorage`, removes it from the address bar, and sends it on every API call. Opened without a token, the page shows `Open the URL that shipit-factory start printed`.
- F1.7: Given an open page whose token gets `401` (the factory restarted), when the page next calls the API, then it clears the token and shows `The factory restarted: open the URL it printed`.
- F1.8: Given `factory/ui/dist` is missing, when `start` runs, then it prints `UI not built: run npm install in factory/` instead of the `UI:` line, serves the API but no page, and keeps polling.
- F1.9 (added at planning): Given `ui.port: 0`, when `start` runs, then it listens on a free port and prints that port in the `UI:` line. `ui.port` must be a whole number from 0 to 65535, or config validation rejects it. Tests use `0`, so parallel tests and a running factory never collide.

### F2: See where each request is
`owner opens the Graph tab → sees one row per request, across repos, each node coloured by state`

**Rows** come from what each poll can read on GitHub:
- A **request row** is an open issue with a stage label: `request`, `spec`, `plan` or `tracking`.
- A **slice** is a sub-issue, not labelled `question`, of an issue labelled `tracking`. It appears in its parent's row, not in a row of its own.
- An **issue row** is an open issue with `ready`, `building`, `blocked` or `inReview` that is neither a request row nor a slice. A request that went straight to a PR (P2's `request` row ending `DONE`) loses its stage label there, so it shows as an issue row from then on.
- A row that closes stays in memory, marked `closed`, until the factory restarts.

**Lanes:** a row has one lane for the feature, request → questions → spec → plan. A tracking row adds one lane per slice under the plan node, each lane slice → PR → merged, stacked in the slices column, oldest slice first. An issue row is one lane: issue → PR → merged. A lane's **current** node is its furthest node that isn't `next`.

**Node states,** worked out from labels with part 2's rules:

| State | When |
|---|---|
| `done` | A node before its lane's current node, a closed question, a closed slice, or a merged PR |
| `running` | The issue has `building` |
| `yourTurn` | One of these: a spec or plan with `awaitingApproval` and no trusted gate (the case `waitOf` prints as `waits for your approval`); an open question without `answered`; a PR on an issue labelled `inReview` |
| `blocked` | The issue has `blocked` |
| `waiting` | Runnable, or set by a gate, but not yet running. Its `wait` is `waitOf`'s text, for example `waits for a free slot` |
| `pending` | The owner acted on it from the UI since the last poll (F3.10) |
| `next` | The one node after a lane's current node, drawn faded. Each lane shows at most one `next` node |

- F2.1: Given a request row at any stage, when `GET /api/state` answers, then its feature lane has: request, then each question, then spec and plan, as far as they exist, plus one `next` node. Every question of the request sits in the questions column, whichever stage raised it.
- F2.1a: Given a tracking row with three slices (one merged, one in review, one blocked), when the state is built, then the row has three slice lanes under the plan node: slice `done` → PR `done` → merged `done`; slice `done` → PR `yourTurn` → merged `next`; slice `blocked` → PR `next`.
- F2.2: Given an issue row, when the state is built, then its nodes are issue → PR → merged.
- F2.3: Given rows in the state, when the Graph tab renders, then each row shows its nodes left to right with their state. A `yourTurn` node shows `Your turn`, and clicking any node opens its GitHub URL in a new tab.
- F2.6 (added at planning): Given a tracking row, when the Graph tab renders, then nodes sit in fixed columns (request, questions, spec, plan, slices, PRs, merged), slice lanes stack under the plan node, and SVG lines connect each edge.
- F2.4: Given rows from several repos, when the owner picks a repo in the filter, then only that repo's rows show. By default the graph shows open rows. `Show finished` also shows rows that closed while the factory was running.
- F2.5: Given a `waiting` node, when the owner hovers it, then it shows its `wait` text exactly as `shipit-factory status` prints it.

### F3: Act on what waits for you
`owner opens the Inbox tab → sees each yourTurn and blocked node → clicks an action → the factory applies the label → the item shows it's done`

- F3.0 (added at planning): Given the state, when the Inbox tab renders, then it lists every `yourTurn` and `blocked` node across repos, oldest issue first by its `createdAt`, each linking to its issue, and no other nodes. It holds no data of its own: the factory's comments on the issue say why it waits.

The UI acts through the factory's `gh` login. On GitHub, its comments and labels appear under that account, which is normally yours. That login needs write access to each repo, as P2-F9 already requires for the factory's own labels.

- F3.1: Given a spec or plan in `yourTurn`, when the owner clicks **Approve**, then the factory adds `approved` to the issue, and the item shows `Approved`.
- F3.2: Given a spec or plan in `yourTurn`, when the owner enters a comment and clicks **Request changes**, then the factory first posts the comment on the feature's PR, then adds `changesRequested` to the issue. The PR is the one in the factory's awaiting comment (P2-F5.1), read by `revisePr` when the action runs. It is posted with `gh pr comment <url>`.
- F3.3: Given an open question, when the owner enters an answer and clicks **Answer**, then the factory first posts the answer as a comment on the question issue, then adds `answered` to it.
- F3.4: Given a `blocked` issue, when the owner clicks **Retry**, then the factory does what `retryHow` (`blocked.ts`) tells a human to do:
  - for a stage issue, it removes `blocked`;
  - for a ready issue or slice, it adds `ready`, and the claim removes `blocked`.

  The button reads `Retry`, and the item says `Fix what the issue's latest factory comment asks first, if anything`, linking to the issue.
- F3.5: Given a PR in review, when the Inbox renders, then the item links to the PR and offers no merge button. Merging stays on GitHub.
- F3.6: Given **Request changes** or **Answer** with an empty or whitespace-only text, when it's sent, then the API answers `400` and nothing is posted or labelled.
- F3.7: Given an action whose issue no longer has the labels it needs, when it's sent, then the API answers `409` with the issue's current stage and wait text, and changes nothing. For example, **Approve** on an issue that has lost `awaitingApproval`. The API reads the issue's labels from GitHub before acting.
- F3.8: Given a comment that posted and a label change that then failed, when the API answers, then it answers `502` with `Comment posted; label not added: <error>`.
  - Each comment the UI posts ends with `<!-- shipit-factory:ui <action> <sha256 of the text, first 12 hex> -->`.
  - Sending the same action with the same text again finds that marker on the target. It then adds the label without posting a second comment.
- F3.9: Given an action that added a label, when it succeeds, then the factory records it with `noteOwnLabel`. The next claim and `settleGates` then trust it even if GitHub's events feed hasn't caught up. A removed label needs no record: the factory's own login is trusted when the feed shows it.
- F3.10: Given a successful action, when the page next calls `GET /api/state`, then the acted-on node shows `pending`, with the action's name, and a new `ETag`, until the next poll's state replaces it. The node offers no actions while `pending`.

### F4: Send a request
`owner fills in the New request form → the factory creates the request issue → owner sees its link and a new row in the graph`

- F4.1: Given the form, when it opens, then **Repo** lists the repos in `shipit.yml`. **Build model** is a text field:
  - empty means the repo's default;
  - it suggests `opus`, `sonnet`, `haiku` and every model name already in `shipit.yml`.
- F4.2: Given a repo, a title and text, when the owner submits, then the UI sends `POST /api/requests`. That calls `submitRequest` (P2 `intake.ts`), and the UI shows the new issue's number and link.
- F4.3: Given a build model that fails P1-F1.4's name check, or an empty title or text, when it's posted, then the API answers `400` naming the field, and no issue is created.
- F4.4: Given a repo that `submitRequest` refuses, for example one with missing labels, when the owner submits, then the API answers `422` with its reason, the UI shows the reason word for word, and no issue is created.

### F5: Change settings
`owner opens Settings → changes the queue or models → saves → the next poll uses them`

**Settings** are the fields the UI edits:
- `concurrency`, `pollIntervalSeconds`, `runTimeoutMinutes` and `budgetUsd`;
- the top-level `models.build` and `models.review`;
- the `repos` list: each repo's `github`, `path` and `models`.

Only these fields reload while the factory runs. Changing anything else in the file still needs a restart. This changes part 1's decision to read config once at start, for these fields only.

- F5.1: Given the Settings tab, when it opens, then it shows each setting with its current value.
- F5.2: Given valid changes, when the owner saves, then the UI sends all the settings in `PUT /api/settings`. The factory writes only the values that differ into `shipit.yml`, keeping comments, key order and every other field.
- F5.3: Given changes that config validation (`validate`, `duplicateLabels`) would reject, when saved, then the API answers `400` with each error by field path, and the file is unchanged.
- F5.4: Given a saved change, when the next poll starts, then it uses the new values without a restart.
  - A lower `concurrency` doesn't stop running runs; it only stops new claims until fewer are running.
  - A new `pollIntervalSeconds` applies from the next wait between polls.
- F5.5: Given a repo removed, or its `path` changed, in Settings while it has an issue labelled `building` or `inReview`, when saved, then the API answers `400` with `<repo> has running or in-review issues; change it when they're done`, and the file is unchanged. Otherwise cleanup would run git against a clone that doesn't own those worktrees.
- F5.6: Given a hand edit to `shipit.yml` while the factory runs, when the next poll starts, then:
  - If the file is valid, it applies the changed settings and logs once, for each other changed field, `<field> changed: restart to apply`.
  - If the file is invalid, it keeps the current config and logs each error once.
- F5.7: Given `labels`, `worktreeRoot`, `logDir`, `allowedTools` or `ui`, when Settings renders, then they aren't shown.

### F6: Stay fast
`owner leaves the UI open all day → it stays current without slowing the factory or GitHub`

- F6.1: Given a running factory, when `GET /api/state` is called, then it answers from the state built at the last poll, held in memory, and runs no `gh` command.
- F6.2: Given an unchanged state, when the page calls `GET /api/state` with the `ETag` it last got, then the API answers `304` with no body.
- F6.3: Given the page open, when 5 seconds pass, then it calls `GET /api/state` again and shows the new state.
- F6.7 (added at planning): Given the page open, when the tab is hidden, then it makes no `GET /api/state` calls, and it calls once as soon as the tab is shown again.
- F6.4: Given a poll, when the state is built, then it costs at most these `gh` calls beyond what the status step already makes:
  - one sub-issue list per request row whose `waitOf` returned before reading its questions;
  - one linked-PR read (`linkedPr`) per open slice and per issue row in `inReview`.

  Everything else comes from what the poll already read.
- F6.5: Given `npm run build:ui`, when it finishes, then the JavaScript it outputs totals at most 300 KB gzipped, and a test fails the build if it's larger.
- F6.6: Given the Graph tab with 100 rows, when the state changes in only one row, then only that row re-renders. Rows are memoised by row id and the row's own fingerprint, and a unit test counts renders to check this.

## Approach

`shipit-factory start` also serves the UI. It's a small HTTP server on Node's `http` module, inside the factory process, on `127.0.0.1`. It serves `factory/ui/dist` (built by Vite from React, shadcn/ui and Tailwind) and a JSON API.

**Reads.** The status step (`status.ts`) already walks every request and works out its stage and wait text once per poll (P2-F12.1). It becomes the one read model:
- `repoStatus` also collects what the graph needs: the sub-issues it already reads for tracking, the questions `questionsOf` already reads (or one sub-issue list where `waitOf` returned early), and one linked-PR read per open slice and in-review issue row (F6.4).
- `graph.ts` turns that into `State`, with `waitOf` (exported) supplying each node's `wait`.
- `status.json`, and so `shipit-factory status`, is written from the same pass.
- The API answers from the last `State` in memory, with an `ETag` of its hash. So the page can refresh every 5 seconds at no cost to GitHub.
- A row that closes stays in memory, marked `closed`, until the factory restarts. Closed rows cost no `gh` calls.

**Writes.** These are the labels and comments the owner would add by hand:
- `actions.ts` reads the issue's labels, checks the action still applies, posts any comment (with its marker), changes the label, calls `noteOwnLabel` for an added label, and marks the node `pending` in the in-memory `State` (F3.10).
- `settings.ts` edits `shipit.yml` through `yaml`'s `Document` API, so comments survive. It checks the result with `config.ts`'s `validate` and `duplicateLabels` (exported) before writing.
- At the start of each poll, `poll.ts` re-reads the file if its modification time changed, and applies only the settings fields (F5.6).

**Install.** `factory/ui/` is its own npm project. `factory/package.json` gains:
- `build:ui`: `npm --prefix ui ci && npm --prefix ui run build`;
- a `prepare` script that runs `build:ui`.

So `npm install` in `factory/`, the existing install step, always builds `dist`. `dist` isn't committed. `factory/AGENTS.md`'s "no build step" line changes to say the UI has one, run by `npm install`.

**Tests.**
- UI unit tests: Vitest and Testing Library, beside the components in `factory/ui/src/`.
- UI end-to-end tests: Playwright in `factory/ui/e2e/`. They drive `shipit-factory start` from part 1's harness (fake `gh` and `claude`) and the built UI.
- API end-to-end tests stay in `factory/e2e/`, with Vitest.
- `testing.md` gains the rows `Factory UI | unit | beside the code in factory/ui/src/ | Vitest + Testing Library` and `Factory UI | end-to-end | factory/ui/e2e/*.spec.ts | Playwright`.
- `verification.md`'s factory line adds `&& npm run build:ui && npm --prefix ui test && npm --prefix ui run e2e`.

Rejected:
- **A separate `shipit-factory ui` process** that reads `status.json`. It would work while the factory is stopped. But it needs its own `gh` calls, and it can't apply settings without signalling the factory.
- **A static page that calls GitHub directly.** It needs a token in the browser and can't write `shipit.yml`.
- **Server push (SSE or WebSocket)** instead of a 5-second refresh with `ETag`. More moving parts for one local user, and a `304` costs almost nothing.
- **One free-form graph of everything.** It gets unreadable past a few features.
- **A separate Inbox list in the API.** It would be a second place that decides what waits on you, and it could disagree with the graph.
- **Reloading the whole `shipit.yml` live.** A renamed label would orphan issues carrying the old name, and a moved `worktreeRoot` would lose worktrees.
- **Restarting the factory on save** (part 1's plan). It drops the UI's connection and restarts running runs through resume, just to apply a model or concurrency change.
- **Caching closed issues and merged PRs for the life of the process.** Issues and PRs can be reopened. Part 1 tells the owner to re-add `ready` after a PR closes unmerged.
- **Committing `ui/dist`.** Built files in every diff. `prepare` builds them on install instead.
- **An Express or Fastify server.** One more dependency for five routes.

```yaml
# shipit.yml (CHANGED): new, optional; restart to change
ui:
  port: 4870   # 0: any free port (F1.9)
```

```ts
// factory/src/graph.ts (NEW): built in the status step, once per poll; the UI's only read model
type NodeKind = "request" | "question" | "spec" | "plan" | "slice" | "pr" | "merged" | "issue";
interface GraphNode {
  id: string; kind: NodeKind; label: string; state: NodeState; url: string | null;
  issue: number | null;                 // the issue an action on this node targets
  createdAt: string | null;             // the issue's, for Inbox order
  wait?: string;                        // waitOf's text, for `waiting`
  doc?: "spec" | "plan";                // for a spec or plan in `yourTurn`
  retry?: "removeBlocked" | "addReady"; // for `blocked` (F3.4)
  pending?: string;                     // the action taken since the last poll (F3.10)
}
type NodeState = "done" | "running" | "yourTurn" | "blocked" | "waiting" | "next" | "pending";
interface GraphRow { id: string; repo: string; issue: number; title: string; closed: boolean; closedAt: string | null; fingerprint: string; nodes: GraphNode[]; edges: [string, string][] }
interface State { etag: string; lastPollAt: string | null; repos: string[]; rows: GraphRow[] } // repos: names from config, for the filter
function buildState(collected: CollectedRepo[], previous: State | null, now: Date): State; // CollectedRepo: what repoStatus read for one repo

// factory/src/status.ts (CHANGED): repoStatus also returns CollectedRepo; waitOf is exported; writeStatus hands the result to buildState

// factory/src/server.ts (NEW): node:http on 127.0.0.1; token, Host and Origin checks (F1.3–F1.4); serves ui/dist
function startServer(f: Factory, opts: { port: number; token: string; uiDir: string }): Promise<{ close(): Promise<void> }>;

// factory/src/api.ts (NEW): the routes
// GET  /api/state                          → State (ETag, 304)
// POST /api/requests   { repo, title, text, buildModel? }                                       → 201 { number, url } | 400 | 422 { reason }
// POST /api/actions    { repo, issue, action: "approve" | "requestChanges" | "answer" | "retry", text? } → 204 | 400 | 409 { stage, wait } | 502
// GET  /api/settings                       → Settings
// PUT  /api/settings   Settings            → 204 | 400 { errors: { path, message }[] }

// factory/src/settings.ts (NEW)
interface Settings { concurrency: number; pollIntervalSeconds: number; runTimeoutMinutes: number; budgetUsd?: number; models: Models; repos: RepoConfig[] }
function readSettings(path: string): Settings;
function writeSettings(path: string, next: Settings, busyRepos: string[]): { ok: true } | { ok: false; errors: { path: string; message: string }[] };

// factory/src/github.ts (CHANGED): what actions need
interface GitHub {
  // …parts 1 and 2…
  issue(repo: string, n: number): Promise<Issue>;                      // F3.7: one issue's current labels
  commentOnPr(prUrl: string, body: string): Promise<void>;             // F3.2: gh pr comment
  prHasCommentWithMarker(prUrl: string, marker: string): Promise<boolean>; // F3.8
}

// factory/src/config.ts (CHANGED): exports validate and duplicateLabels; FactoryConfig gains ui: { port: number }
// factory/src/poll.ts (CHANGED): re-reads shipit.yml when its mtime changed and applies only Settings fields (F5.4, F5.6)
// factory/src/cli.ts (CHANGED): start picks a token, starts the server before the first poll (F1.1, F1.5, F1.8)
```

## Out of scope

- Hosting the UI anywhere but this machine, more than one user, or logins.
- Starting, stopping or pausing the factory from the UI.
- Merging PRs from the UI.
- Editing label names, `worktreeRoot`, `logDir`, `allowedTools` or `ui` from the UI.
- A choice of review model per request. As part 2 decided, an issue's `Models:` line sets only the build model.
- Showing run logs in the UI. A blocked item shows the factory's comment, which names the log file where part 1 wrote one.
- Mobile layouts, and rows that closed before the factory's last start.

## Open questions

None. The owner decided on 2026-12-10:
1. The factory serves the UI.
2. One row per request, with stage columns.
3. A request picks only its build model.
4. Settings cover the queue, models and repos; label names stay in the file only.
5. The UI listens on `127.0.0.1` and needs the start token.
6. The page refreshes every 5 seconds, and performance matters.
7. The graph is a CSS grid with SVG connector lines, not React Flow: rows have fixed columns, so pan, zoom and free layout would go unused, and it saves about 50 KB of the page budget.

## Release notes

`shipit-factory start` now prints the link to a local dashboard. From it you can send requests, approve specs and plans, answer questions, retry blocked runs, and change models and the build queue. A graph shows each request's path from request to merged PR, across all your repos.
