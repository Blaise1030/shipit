# Factory UI: a sidebar of requests per repo: slice plan

- Status: draft
- Spec: [docs/specs/2026-12-12-factory-requests-sidebar.md](../specs/2026-12-12-factory-requests-sidebar.md)
- Parent: none yet (filed on approval)

```mermaid
flowchart LR
  S1[1 · Open a request from the sidebar (walking skeleton)]
  S1 --> S2[2 · Act on a request]
  S1 --> S3[3 · Add a repository]
  S1 --> S4[4 · Show finished]
  S1 --> S5[5 · Agent session]
```

Waves: **1** → **2, 3, 4, 5**. They share `App.tsx`, `AppSidebar.tsx` and `RequestPage.tsx`, so they are dispatched at most 3 at once, merged one at a time, and the later ones merge main first. Terms are as in the spec. Slice 1 adds the request list beside the old pages; each later slice removes the page it replaces (the spec's F2.5 removals are split that way). The migration of tests that open a flow (`openFlow`, `selectTab`, `getByRole("tab`) is done by each slice for the pages it removes; the last slice deletes both `openFlow.ts` files.

## Slice 1: Open a request from the sidebar (walking skeleton)

- Tracker: none yet
- Depends on: none
- Flow: Owner opens the dashboard → sees each repo's open specs (slices nested) and tasks in the sidebar with a mark and badge → clicks one → sees its loop
- Acceptance criteria:
  - F2.1: Given a repo group, then it is titled `owner/name` and lists, newest first, its open requests (a row is open until its issue is closed or, for a spec request, every slice is done; a blocked row is open; slices are oldest first, as P3): spec requests with their slices nested under them (one row per slice, each one PR), and tasks. A row shows the issue title and one **mark** for its state, from the table below. First **+ New request**, which opens the request form for that repo.
  - F2.2: Given a request or slice in `yourTurn` or `blocked`, then its row shows the badge `needs you` (its mark stays), and a spec row also shows it when any of its slices does. No count. The Inbox page is removed; its actions (approve, request changes, answer, retry) are on the request page (F3.2).
  - F2.5: Given the sidebar, then its footer has **Settings**; the **All repos** group, and the fixed Graph, Inbox, New request and Terminal items, are gone. Home (no request open) shows a one-line prompt: pick a request or add a repository.
  - F3.1: Given a request row, when clicked, then the page shows that request's loop (the graph, P3-F2, for that one row) with the current node marked. A spec request shows its slices in the graph, and clicking a slice row in the sidebar opens its parent's page with that slice's node marked (a slice is a node in its feature row, not a row of its own). Actions on a slice's node target the slice's issue (P3-F3).
  - F5.1: Given the server, then these routes and their behaviour are unchanged: `/api/state`, `/api/actions`, `/api/requests`, `/api/repos*`, `/api/terminal`. The page only regroups what they return.
  - F5.2: Given the sidebar's collapse state and the open request, then they are kept for the browser tab and dropped on a `401` or when the repo or request is gone (sidebar F1.5, F1.6), and the fallback is then Home. Sidebar F1.1 to F1.7 otherwise stand, except the groups and items F1.2, F1.3 and F2 define, which F1 to F4 here replace.
- End-to-end test: factory/ui/e2e/requests-sidebar.spec.ts: fake gh with one spec request (two slices, one needing the owner) and one task → the group lists them with marks, the spec row and the slice show `needs you`, Settings is in the footer, Home shows its prompt → click a slice → the parent's page opens with that slice marked → reload → the same request is open; delete the request's repo → Home. The old Graph, Inbox, New request and Terminal items stay until slices 2 and 5.
- Unit tests: F2.1 (order, nesting, open rule, `+ New request`), F2.2, F2.5 (Home, Settings footer; the removal of the fixed items lands in slices 2 and 5), F3.1, F5.1 (no server file changes), F5.2, one each
- Touches: `App.tsx`, `AppSidebar.tsx`, new `RequestPage.tsx` and a request selector, `Graph.tsx` (one row)
- Builds: the request rows and marks, the request page (loop only)
- Owner: the factory UI  ·  Shared seams: `App.tsx`, `AppSidebar.tsx`, `RequestPage.tsx`
- Not in this slice: acting on a request (slice 2), Add repository (slice 3), Show finished (slice 4), agent sessions (slice 5)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (typecheck, unit, serial e2e, `build:ui` under 300 KB, UI unit, Playwright, `node --test test/*.test.js`), and the PR links this item

## Slice 2: Act on a request from its page

- Tracker: none yet
- Depends on: 1
- Flow: Owner opens a request that needs them → approves, requests changes, answers or retries on its page → the sidebar badge clears
- Acceptance criteria:
  - F3.2: Given a request waiting on you, then its page shows the action for that node (approve, request changes, answer a question, retry), exactly as the Inbox did (P3-F3), and nothing else is needed to act on it.
- End-to-end test: factory/ui/e2e/inbox-approve.spec.ts and inbox-answer-retry.spec.ts, moved to the request page: approve a spec, request changes on a plan, answer a question, retry a blocked node, a stale action is refused; the badge clears. Then Graph, Inbox, All repos and the fixed per-repo Graph, Inbox and New request items are gone (`+ New request` is the way in).
- Unit tests: F3.2 (each action), plus: no Graph, Inbox or All repos item exists, one each
- Touches: `RequestPage.tsx`, `Inbox.tsx` (its per-item actions as a per-request selector), `AppSidebar.tsx`, `NewRequest.tsx` (opened from `+ New request`)
- Builds: the per-request action area
- Owner: the factory UI  ·  Shared seams: `App.tsx`, `AppSidebar.tsx`, `RequestPage.tsx`
- Not in this slice: the rest of the removals (Repos in slice 3, Terminal in slice 5)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (typecheck, unit, serial e2e, `build:ui` under 300 KB, UI unit, Playwright, `node --test test/*.test.js`), and the PR links this item

## Slice 3: Add a repository from the sidebar

- Tracker: none yet
- Depends on: 1
- Flow: Owner clicks Add repository → picks a repo → its group appears; its header menu stops watching or creates labels
- Acceptance criteria:
  - F1.1: Given the sidebar, then **Add repository** is its top item and opens the add flow of [factory-repos](2026-12-10-factory-repos.md) (your GitHub list, find the clone, add an unlisted repo, Create labels) in a dialog. The **Repos** page is removed; Stop watching and a repo's state move to its group (F2.4).
  - F1.2: Given a repo is added, then the dialog closes and its group appears at once (as P3-F5.6 and sidebar F1.3 say) with its requests.
  - F2.4: Given a group, then its header menu has **Stop watching** and **Create labels** (factory-repos F3, F2.6), and a repo that isn't live yet shows `waiting for the next poll`, and its rows and **+ New request** are disabled.
- End-to-end test: factory/ui/e2e/repos.spec.ts, repos-clone, repos-labels, repos-stop, repos-live moved to the dialog and the group menu: add from the GitHub list, find the clone, add unlisted, create labels, stop watching; a repo not yet live shows `waiting for the next poll` and its rows and `+ New request` are disabled; the dialog closes and the group appears at once. The Repos page is gone.
- Unit tests: F1.1, F1.2, F2.4, one each
- Touches: `AppSidebar.tsx`, `Repos.tsx` (as a dialog and a group menu)
- Builds: the Add repository dialog
- Owner: the factory UI  ·  Shared seams: `App.tsx`, `AppSidebar.tsx`, `RequestPage.tsx`
- Not in this slice: Show finished (slice 4), sessions (slice 5)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (typecheck, unit, serial e2e, `build:ui` under 300 KB, UI unit, Playwright, `node --test test/*.test.js`), and the PR links this item

## Slice 4: Show finished requests

- Tracker: none yet
- Depends on: 1
- Flow: Owner toggles Show finished in a group → finished requests appear in the list
- Acceptance criteria:
  - F2.3: Given finished requests (a row with `closed`, or a slice whose PR node is done), then they are hidden, and the group's **Show finished** toggle lists them (P3's Show finished, moved here; this is decided).
- End-to-end test: factory/ui/e2e/graph.spec.ts, the Show finished case moved to the group: a closed request and a slice with a merged PR are hidden, then shown after the toggle.
- Unit tests: F2.3, one
- Touches: `AppSidebar.tsx`, the request selector
- Builds: the Show finished toggle
- Owner: the factory UI  ·  Shared seams: `App.tsx`, `AppSidebar.tsx`, `RequestPage.tsx`
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (typecheck, unit, serial e2e, `build:ui` under 300 KB, UI unit, Playwright, `node --test test/*.test.js`), and the PR links this item

## Slice 5: Run an agent session on a request

- Tracker: none yet
- Depends on: 1
- Flow: Owner opens a request → Start session (model, folder) → sees the live terminal, and the row shows the agent icon → it ends and the mark goes
- Acceptance criteria:
  - F3.3: Given the request's page, then it has an **Agent** area: it says `No agent session` and offers **Start session** (the model dropdown and the Folder list of factory-terminal F2, for this repo). The Folder defaults to the request's own worktree when one exists, else the repo's folder; a spec request has no worktree of its own, so it defaults to the repo's folder. Start opens a real `claude` session there.
  - F4.1: Given a session was started from a request's page, then its row has a running mark (client state: a reload loses the mark, as it loses the terminal view; the server's session list is not exposed), and its page's Agent area shows the live terminal. When the session ends, the mark and the terminal go.
  - F4.2: Given no session is running, then there is no Terminal item anywhere in the sidebar. The old Terminal page is removed.
  - F4.3: Given a session on request A, when the owner opens request B or Home, then A's session keeps running (each request's terminal stays mounted); the server's cap of 3 sessions and the build-running refusal are unchanged.
- End-to-end test: factory/ui/e2e/terminal.spec.ts and terminal-model.spec.ts moved to the request page with the fake claude: Start session on a task defaults to its worktree, on a spec to the repo folder; the live terminal shows, the row has the agent icon; open another request and come back, the session is still running; end it, the icon and terminal go; with no session there is no Terminal item; the 3-session cap and the build-running refusal still answer. The Terminal page is gone.
- Unit tests: F3.3, F4.1, F4.2, F4.3, one each
- Touches: `RequestPage.tsx`, `Terminal.tsx` (kept mounted per request instead of per repo), `AppSidebar.tsx`
- Builds: the Agent area
- Owner: the factory UI  ·  Shared seams: `App.tsx`, `AppSidebar.tsx`, `RequestPage.tsx`
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (typecheck, unit, serial e2e, `build:ui` under 300 KB, UI unit, Playwright, `node --test test/*.test.js`), and the PR links this item

## Deployment

Merge only: the factory UI is served from this repo by a local daemon, and no slice has a manual step. Restart the daemon after the last merge.
