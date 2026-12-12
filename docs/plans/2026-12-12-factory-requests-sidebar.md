# Factory UI: a sidebar of requests per repo: slice plan

- Status: approved (2026-12-12)
- Spec: [docs/specs/2026-12-12-factory-requests-sidebar.md](../specs/2026-12-12-factory-requests-sidebar.md)
- Parent: #134

```mermaid
flowchart LR
  S1[1 · Open a request from the sidebar (walking skeleton)]
  S1 --> S2[2 · Act on a request]
  S1 --> S3[3 · Add a repository]
  S2 --> S4[4 · Agent session]
  S3 --> S4
```

Slice 1 adds the request list beside the old pages. Slices 2 and 3 can run in parallel, but both edit `AppSidebar.tsx`, so they merge one at a time and the second merges main first. Each of slices 2 to 4 removes the page its flow replaces (spec F2.6); slice 4, last by dependency, deletes both `openFlow.ts` files. Terms are as in the spec. The verification checks are in `docs/conventions/verification.md`; the bundle must stay under 300 KB gzipped.

## Slice 1: Open a request from the sidebar (walking skeleton)

- Tracker: #135
- Depends on: none
- Flow: Owner opens the dashboard → sees each repo's open specs (slices nested, with titles) and tasks in the sidebar with a mark and badge → clicks one → sees its loop
- Acceptance criteria:
  - F2.1: Given a repo group, then it is titled `owner/name` and lists, newest first, its open requests (a row is open until its issue is closed or, for a spec request, every slice is done; a blocked row is open; slices are oldest first, as P3): spec requests with their slices nested under them (one row per slice, each one PR), and tasks. A row shows the issue title (a slice's from `title`, F5.3) and one **mark** for its state, from the table below. First **+ New request**, which opens the request form for that repo.
  - F2.2: Given a request or slice in `yourTurn` or `blocked`, then its row shows the badge `needs you` (its mark stays), and a spec row also shows it when any of its slices does. No count. Its actions (approve, request changes, answer, retry) are on the request page (F3.2).
  - F2.5: Given the sidebar, then its footer has **Settings**, and Home (no request open) shows a one-line prompt: pick a request or add a repository.
  - F3.1: Given a request row, when clicked, then the page shows that request's loop (the graph, P3-F2, for that one row) with the current node marked. A spec request shows its slices in the graph, and clicking a slice row in the sidebar opens its parent's page with that slice's node marked (a slice is a node in its feature row, not a row of its own). Actions on a slice's node target the slice's issue (P3-F3).
  - F5.2: Given the sidebar's collapse state and the open request, then they are kept for the browser tab and dropped on a `401` or when the repo or request is gone (sidebar F1.5, F1.6), and the fallback is then Home. Sidebar F1.1 to F1.7 otherwise stand, except the groups and items F1.2, F1.3 and F2 define, which F1 to F4 here replace.
  - F5.3a: Given `GET /api/state`, then each `slice` node has an additive `title` (the slice issue's title).
- End-to-end test: factory/ui/e2e/requests-sidebar.spec.ts: fake gh with one spec request (two slices, one needing the owner) and one task → the group lists them with titles, marks and `needs you`, Settings is in the footer, Home shows its prompt → click a slice → the parent's page opens with that slice marked → reload → the same request is open; a repo removed through the API → Home. The old Graph, Inbox, New request, Repos and Terminal items stay until later slices.
- Unit tests: F2.1 (order, nesting, open rule, `+ New request`), F2.2, F2.5, F3.1, F5.2, F5.3a (slice `title` in `/api/state`), one each. Also: the page calls only the existing routes
- Touches: `factory/src/graph.ts` (slice `title`), `App.tsx`, `AppSidebar.tsx`, new `RequestPage.tsx` and a request selector, `Graph.tsx` (one row), the new `openRequest` helper, and the migration of the specs that open a flow but belong to no later slice (`settings`, `request`, `sidebar`, `open`, `App.test`, `Sidebar.test`)
- Builds: the request rows and marks, the request page (loop only), the slice `title`
- Owner: the factory UI
- Not in this slice: acting on a request (slice 2), Add repository (slice 3), agent sessions (slice 4)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 2: Act on a request from its page

- Tracker: #136
- Depends on: 1
- Flow: Owner opens a request that needs them → approves, requests changes, answers or retries on its page → the badge clears; Graph and Inbox pages are gone; finished requests are behind Show finished
- Acceptance criteria:
  - F2.3: Given **finished** requests, then they are hidden. A row is finished when its `closed` is true (`GraphRow.closed`) or, for a spec request, every slice's PR node is `done`; a slice is finished when its PR node is `done`. The request's page still draws every node. The group's **Show finished** toggle lists them (P3's Show finished, moved here; this is decided).
  - F3.2: Given a request waiting on you, then its page shows the action for that node (approve, request changes, answer a question, retry), exactly as the Inbox did (P3-F3), and nothing else is needed to act on it.
- End-to-end test: factory/ui/e2e/inbox-approve.spec.ts and inbox-answer-retry.spec.ts, moved to the request page: approve a spec, request changes on a plan, answer a question, retry a blocked node, a stale action is refused; the badge clears. graph.spec.ts: a finished request and a finished spec are hidden, then shown after Show finished.
- Unit tests: F2.3, F3.2 (each action), plus: the All repos group and the fixed Graph, Inbox and New request items are gone (F2.6, first part), one each
- Touches: `RequestPage.tsx`, `Inbox.tsx` (per-item actions as a per-request selector), `AppSidebar.tsx`, `NewRequest.tsx` (opened from `+ New request`), `Graph.tsx`
- Builds: the per-request action area, the Show finished toggle
- Owner: the factory UI
- Not in this slice: the Repos page (slice 3), the Terminal item (slice 4)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 3: Add a repository from the sidebar

- Tracker: #137
- Depends on: 1
- Flow: Owner clicks Add repository → picks a repo → its group appears; its header menu stops watching or creates labels; the Repos page is gone
- Acceptance criteria:
  - F1.1: Given the sidebar, then **Add repository** is its top item and opens the add flow of [factory-repos](2026-12-10-factory-repos.md) (your GitHub list, find the clone, add an unlisted repo, Create labels) in a dialog. The **Repos** page is removed; Stop watching and a repo's state move to its group (F2.4).
  - F1.2: Given a repo is added, then the dialog closes and its group appears at once (as P3-F5.6 and sidebar F1.3 say) with its requests.
  - F2.4: Given a group, then its header menu has **Stop watching** and **Create labels** (factory-repos F3, F2.6), and a repo that isn't live yet shows `waiting for the next poll`, and its rows and **+ New request** are disabled.
- End-to-end test: factory/ui/e2e/repos.spec.ts, repos-clone, repos-labels, repos-stop, repos-live moved to the dialog and the group menu: add from the GitHub list, find the clone, add unlisted, create labels, stop watching; a repo not yet live shows `waiting for the next poll` and its rows and `+ New request` are disabled; the dialog closes and the group appears at once.
- Unit tests: F1.1, F1.2, F2.4, plus: the Repos page is gone (F2.6, second part), one each
- Touches: `AppSidebar.tsx`, `Repos.tsx` (as a dialog and a group menu)
- Builds: the Add repository dialog
- Owner: the factory UI
- Not in this slice: agent sessions (slice 4)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 4: Run an agent session on a request

- **Superseded** (2026-12-12) by [factory-herdr](2026-12-12-factory-herdr.md): the owner chose herdr to run agents, so this slice is not built.

- Tracker: none yet
- Depends on: 2, 3
- Flow: Owner opens a request → Start session (model, folder) → sees the live terminal, and the row shows the agent icon → it ends and the terminal goes; the Terminal item and page are gone
- Acceptance criteria:
  - F3.3: Given the request's page, then it has an **Agent** area: it says `No agent session` and offers **Start session** (the model dropdown and the Folder list of factory-terminal F2, for this repo). The Folder defaults to the request's own worktree when one exists (the folder `GET /api/terminal`'s `folderIssues` maps to the node's issue number and `folderRepos` to the node's repo, which can differ from its row's), else the repo's folder; a spec request has no worktree of its own, so it defaults to the repo's folder. Start opens a real `claude` session there.
  - F4.1: Given a session was started from a request's page, then its row has a running mark (client state: a reload loses the mark, as it loses the terminal view; the server's session list is not exposed), and its page's Agent area shows the live terminal. When the session ends, the mark and the terminal go.
  - F4.2: Given no session is running, then there is no Terminal item anywhere in the sidebar. The old Terminal page is removed.
  - F4.3: Given a session on request A, when the owner opens request B or Home, then A's session keeps running (a request's terminal stays mounted while its session runs, so at most 3 are mounted); the server's cap of 3 sessions and the build-running refusal are unchanged.
  - F4.4: Given a request or repo that is gone (F5.2), or a session that ends, then its terminal is unmounted and its websocket closed. A page reload loses the view of a session that is still running; it then counts against the 3-session cap until it ends or idles out (accepted).
  - F5.3b: Given `GET /api/terminal`, then it has an additive `folderIssues`, a map from each factory worktree folder to its issue number (built where `folderRepos` is built, so the page never parses a path).
- End-to-end test: factory/ui/e2e/terminal.spec.ts and terminal-model.spec.ts moved to the request page with the fake claude: Start session on a task defaults to its worktree, on a spec to the repo folder; the live terminal shows and the row has the agent icon; open another request and back, the session still runs; end it, the icon and terminal go; with no session there is no Terminal item; a repo stopped while a session runs unmounts its terminal; the 3-session cap and the build-running refusal still answer.
- Unit tests: F3.3, F4.1, F4.2, F4.3, F4.4, F5.3b (`folderIssues` in `/api/terminal`, a factory e2e), plus: the Terminal item and page are gone (F2.6, third part); both `openFlow.ts` files are deleted. One each
- Touches: `factory/src/terminal.ts` (`folderIssues`), `RequestPage.tsx`, `Terminal.tsx` (mounted per running session), `App.tsx` (a `sessions` map the sidebar reads for the icon), `AppSidebar.tsx`
- Builds: the Agent area, `folderIssues`
- Owner: the factory UI
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Deployment

Merge only: the factory UI is served from this repo by a local daemon, and no slice has a manual step. Restart the daemon after the last merge.
