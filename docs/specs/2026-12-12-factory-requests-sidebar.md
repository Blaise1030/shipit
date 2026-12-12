# Factory UI: a sidebar of requests per repo

- Status: approved (2026-12-12) for F1 to F3.2, F5; F3.3 and F4 (agent sessions) are being redesigned around herdr and need re-approval
- Tracker: none yet (filed with the plan)
- Areas: `factory/ui/src/` (`App.tsx`, `AppSidebar.tsx`, `Graph.tsx`, `Inbox.tsx`, `NewRequest.tsx`, `Terminal.tsx`, `Repos.tsx`, new `RequestPage.tsx`), `factory/ui/e2e/` and the UI tests that open a flow, `factory/AGENTS.md`. Two additive server fields (F5.1).
- Part 7 of the UI. F3.3, F4 and the Terminal part of F2.6 are superseded by [factory-herdr](2026-12-12-factory-herdr.md) (agents run in herdr; the dashboard shows their state). Replaces the fixed per-repo pages of [factory-sidebar](2026-12-12-factory-sidebar.md). Builds on [factory-ui](2026-12-10-factory-ui.md) (**P3**), [factory-terminal](2026-12-10-factory-terminal.md) and [factory-repos](2026-12-10-factory-repos.md); ids **P3-F…** are in P3.

Terms: a **request** is one row of `GET /api/state` (an issue the factory tracks, with its path of nodes). A **spec request** is a feature row: it has a Spec, a Plan and **slices**. A **task** is an issue row with no spec: one buildkit run, one pull request. Each slice is also one buildkit run and one pull request. **Home** is the page when nothing is open. **Settings** stays a factory-wide page (P3-F5), opened from the footer; opening it clears the open request. **Live** and `waiting for the next poll` are as in P3-F5.6. The **build-running refusal** and the **3-session cap** are factory-terminal F2.6a. The **loop** is a request's path: issue → questions → spec → plan → slices → PR → merged (P3-F2).

## Problem

The sidebar lists the same four pages (Graph, Inbox, New request, Terminal) under every repo. The work itself, a spec or a task and its pull request, is not in the sidebar, so you find a request by scanning a graph, and the Terminal is a launcher that has nothing to do with a request.

## Flows

```mermaid
flowchart LR
  A[Add repository] --> G[repo group in the sidebar]
  G --> R[requests: specs with their slices, and tasks]
  R --> P[request page: its loop, its questions, its agent session]
```

### F1: Add a repository from the sidebar
`owner clicks Add repository → picks a repo → it is a group in the sidebar`

- F1.1: Given the sidebar, then **Add repository** is its top item and opens the add flow of [factory-repos](2026-12-10-factory-repos.md) (your GitHub list, find the clone, add an unlisted repo, Create labels) in a dialog. The **Repos** page is removed; Stop watching and a repo's state move to its group (F2.4).
- F1.2: Given a repo is added, then the dialog closes and its group appears at once (as P3-F5.6 and sidebar F1.3 say) with its requests.

### F2: A group per repo, a row per request
`owner reads a repo's group → sees its specs and tasks, and where each stands`

- F2.1: Given a repo group, then it is titled `owner/name` and lists, newest first, its open requests (a row is open until its issue is closed or, for a spec request, every slice is done; a blocked row is open; slices are oldest first, as P3): spec requests with their slices nested under them (one row per slice, each one PR), and tasks. A row shows the issue title (a slice's from `title`, F5.3) and one **mark** for its state, from the table below. First **+ New request**, which opens the request form for that repo.
- F2.2: Given a request or slice in `yourTurn` or `blocked`, then its row shows the badge `needs you` (its mark stays), and a spec row also shows it when any of its slices does. No count. Its actions (approve, request changes, answer, retry) are on the request page (F3.2).
- F2.3: Given **finished** requests, then they are hidden. A row is finished when its `closed` is true (`GraphRow.closed`) or, for a spec request, every slice's PR node is `done`; a slice is finished when its PR node is `done`. The request's page still draws every node. The group's **Show finished** toggle lists them (P3's Show finished, moved here; this is decided).
- F2.4: Given a group, then its header menu has **Stop watching** and **Create labels** (factory-repos F3, F2.6), and a repo that isn't live yet shows `waiting for the next poll`, and its rows and **+ New request** are disabled.
- F2.5: Given the sidebar, then its footer has **Settings**, and Home (no request open) shows a one-line prompt: pick a request or add a repository.
- F2.6: Given the old pages, then each goes when its replacement exists: the **All repos** group and the fixed Graph, Inbox and New request items when requests can be acted on (F3.2); the **Repos** page when Add repository exists (F1.1); the **Terminal** item and page when agent sessions exist (F4.1). The Show finished toggle (F2.3) moves with the Graph.

| State (P3) | Mark | Badge |
|---|---|---|
| `running` | spinner | none |
| `waiting`, `next`, `pending` | dot, grey | none |
| `yourTurn`, `blocked` | dot, amber | `needs you` |
| `done` | check | none |

A spec row takes the mark of its first slice that is not `done`, or of its own stage before slices exist. A running agent session (F4.1) adds a small `agent` icon beside the mark.

### F3: A request opens its loop
`owner clicks a request → sees its path, what it waits for, and its agent`

- F3.1: Given a request row, when clicked, then the page shows that request's loop (the graph, P3-F2, for that one row) with the current node marked. A spec request shows its slices in the graph, and clicking a slice row in the sidebar opens its parent's page with that slice's node marked (a slice is a node in its feature row, not a row of its own). Actions on a slice's node target the slice's issue (P3-F3).
- F3.2: Given a request waiting on you, then its page shows the action for that node (approve, request changes, answer a question, retry), exactly as the Inbox did (P3-F3), and nothing else is needed to act on it.
- F3.3: Given the request's page, then it has an **Agent** area: it says `No agent session` and offers **Start session** (the model dropdown and the Folder list of factory-terminal F2, for this repo). The Folder defaults to the request's own worktree when one exists (the folder `GET /api/terminal`'s `folderIssues` maps to the node's issue number and `folderRepos` to the node's repo, which can differ from its row's), else the repo's folder; a spec request has no worktree of its own, so it defaults to the repo's folder. Start opens a real `claude` session there.

### F4: The terminal is only a running agent session
`owner has an agent running on a request → the sidebar and the page show it`

- F4.1: Given a session was started from a request's page, then its row has a running mark (client state: a reload loses the mark, as it loses the terminal view; the server's session list is not exposed), and its page's Agent area shows the live terminal. When the session ends, the mark and the terminal go.
- F4.2: Given no session is running, then there is no Terminal item anywhere in the sidebar. The old Terminal page is removed.
- F4.3: Given a session on request A, when the owner opens request B or Home, then A's session keeps running (a request's terminal stays mounted while its session runs, so at most 3 are mounted); the server's cap of 3 sessions and the build-running refusal are unchanged.

- F4.4: Given a request or repo that is gone (F5.2), or a session that ends, then its terminal is unmounted and its websocket closed. A page reload loses the view of a session that is still running; it then counts against the 3-session cap until it ends or idles out (accepted).

### F5: Keep what works
- F5.1: Given the server, then these routes and their behaviour are unchanged: `/api/state`, `/api/actions`, `/api/requests`, `/api/repos*`, `/api/terminal`, apart from the two additive fields in F5.3. The page only regroups what they return.
- F5.3: Given `GET /api/state`, then each `slice` node has an additive `title` (the slice issue's title). Given `GET /api/terminal`, then it has an additive `folderIssues`, a map from each factory worktree folder to its issue number (built where `folderRepos` is built, so the page never parses a path).
- F5.2: Given the sidebar's collapse state and the open request, then they are kept for the browser tab and dropped on a `401` or when the repo or request is gone (sidebar F1.5, F1.6), and the fallback is then Home. Sidebar F1.1 to F1.7 otherwise stand, except the groups and items F1.2, F1.3 and F2 define, which F1 to F4 here replace.

## Approach

`App.tsx` keeps `{ repo, request }`. The sidebar reads `GET /api/state` (already polled) and groups `rows` by `row.repo`; a slice row nests under its feature row by the row's own `nodes` (the `slice` nodes carry their issue numbers). `Graph.tsx` is reused for one row; `Inbox.tsx`'s item actions and `Terminal.tsx`'s session UI are lifted into the request page, not rewritten. The stock shadcn `sidebar` is used as shipped, with a nested `SidebarMenuSub` for the slices (always shown, no collapse). The Folder choices come from `GET /api/terminal`'s `folders` and `folderRepos`; the request's worktree is the folder in that list that `worktrees()` names for its issue. `Terminal.tsx` is kept mounted per request instead of per repo, and `Inbox.tsx`'s per-item actions need a per-request selector: this is a refactor of both, and the plan gives it its own slice.

Tests: unit for grouping, nesting, badges, hidden finished, one terminal per request kept; Playwright for add repo from the sidebar, open a request, act on it, start and end a session, with the existing fake `gh` and `claude`. The migration list is the same grep as the sidebar spec's (`openFlow`, `selectTab`, `getByRole("tab`); a new `openRequest({ repo, title })` helper replaces `openFlow` (both `openFlow.ts` files, in `src/` and `e2e/`, are deleted).

Rejected:
- **Keep Graph and Inbox as pages and add requests beside them:** two ways to the same request.
- **A global request list across repos:** the owner asked for groups by repo.
- **Showing the factory's own running build live:** `claude -p` has no interactive terminal and it needs a server change to stream; the owner starts the session instead (F3.3).

## Out of scope

- Attaching to the factory's own build run (`claude -p` has no interactive terminal); the session here is the one the owner starts.
- Server or API changes, search, reordering, a router.

## Open questions

None. The Open questions of the earlier draft are decided in the flows (F2.3, F3.3).

## Release notes

The sidebar now lists your work: add a repository, and under it each spec with its slices, and each task. Slices and tasks are one pull request each. Click one to see its loop, act on what it needs from you, and open its agent session. The Graph, Inbox, Terminal and Repos pages are gone.
