# Factory UI: sidebar layout grouped by repo

- Status: approved (2026-12-12): the owner said to build without a spec gate; both open questions took my recommendation
- Tracker: none yet (filed with the plan)
- Areas: `factory/ui/src/` (`App.tsx`, NEW `AppSidebar.tsx`, `Graph.tsx`, `Inbox.tsx`, `NewRequest.tsx`, `Terminal.tsx`, `components/ui/sidebar.tsx` and what it pulls in via the shadcn CLI), `factory/src/terminal.ts` (one additive field), `factory/ui/e2e/` and the UI unit tests that open a tab or find a `tabpanel`, `factory/AGENTS.md`
- Part 6 of the UI. Builds on [factory-ui](2026-12-10-factory-ui.md) (**P3**), [factory-terminal](2026-12-10-factory-terminal.md) and [factory-repos](2026-12-10-factory-repos.md). Ids **P3-F…** are in P3. The server changes in one place: `GET /api/terminal` gains an additive `folderRepos` field (F2.4).

Terms: a **flow** is one of the dashboard's views: Graph, Inbox, New request, Terminal; **Repos** and **Settings** are factory-wide pages. The **sidebar** is the shadcn Sidebar component in its `inset` variant (the content sits in a rounded, inset panel beside it, `SidebarInset`).

## Problem

The dashboard has six tabs across the top, and each view mixes every repo together: Graph has a repo dropdown, Inbox lists all repos' items, New request has its own repo picker, Terminal lists every folder. With more than one repo you filter by hand in each view.

## Flows

```mermaid
flowchart LR
  S[Sidebar: All repos · each repo · Factory] -->|pick a flow| V[the view, for that repo]
```

### F1: Move around with a sidebar
`owner opens the dashboard → sees a sidebar with their repos and the factory pages, and the current page beside it`

- F1.1: Given a valid token, when the page loads, then it shows the sidebar (`inset` variant) beside the content panel, and the top tab bar is gone. The sidebar's header shows `shipit factory` and `Last poll <time>` (P3-F6.3's value), and the content panel has a header with the current page's name and a button that collapses the sidebar.
- F1.2: Given the sidebar, then it has these groups, top to bottom: **All repos** (Graph, Inbox), then one group per watched repo, then **Factory** (Repos, Settings).
- F1.3: Given a watched repo, when the sidebar renders, then its group is titled `owner/name` and has four items: Graph, Inbox, New request, Terminal. The groups come from `GET /api/repos` (every watched repo, sorted by `owner/name` as the API returns them), not from `state.repos`, so a repo added since the last poll has its group at once. While a repo is not live (P3-F5.6) its group shows the badge `waiting for the next poll` and its items are disabled.
- F1.4: Given an item, when the owner clicks it, then the content panel shows that view and the item is marked current (`aria-current="page"`). Only one item is current. At first load the current item is **All repos › Graph**.
- F1.5: Given the sidebar, when the owner collapses it (button or the component's keyboard shortcut), then only icons show and the panel widens; on a narrow screen it opens over the content as a sheet. The collapse choice and the current item are kept for the browser tab (`sessionStorage`), and cleared on a `401` (F3.2).
- F1.6: Given a kept current item, when the page loads or the repo list changes, then it is used only if its repo is in the repo list now; before `GET /api/repos` has answered, and when the repo is gone (Stop watching in Repos, for example), the current item is **All repos › Graph**.
- F1.7: Given the content panel, then it is a landmark (`role="region"`) named after the page: `<Flow>` for All repos and the Factory pages, `<owner/name> · <Flow>` for a repo. It replaces the tab panels, so tests find a view by that name.

### F2: Each flow is for one repo
`owner picks a flow under a repo → the view shows only that repo`

- F2.1: Given **Graph** under a repo, when opened, then it shows only that repo's rows (P3-F2.4's filter, applied from the sidebar). Under **All repos** it shows every row. The repo dropdown in the Graph header is removed; **Show finished** stays.
- F2.2: Given **Inbox** under a repo, when opened, then it lists the items whose issue lives in that repo (`repoOf`, the repo of the node's GitHub URL, which is the repo an action on it would target, and can differ from its row's repo for a slice or question); under **All repos** every item, oldest first, as P3-F3.0 says. The sidebar badge counts the items in `yourTurn` or `blocked` for that repo (total for All repos) and is omitted at 0; the list also shows `pending` items, which the badge does not count. `inboxItems` takes a repo argument and is the one place both use.
- F2.3: Given **New request** under a repo, when opened, then the **Repo** field is that repo and can't be changed there. There is no New request under All repos. For a repo that isn't live yet the item is disabled (F1.3); the `Available after the next poll` listing of P3's repos slice 5 moves to that disabled item, and `repos-live.spec.ts` is rewritten to check it there.
- F2.4: Given **Terminal** under a repo, when opened, then **Folder** lists only that repo's path and its factory worktrees. `GET /api/terminal` returns `folderRepos`, a map from each folder in `folders` to its `owner/name`, built where the server builds the list (so the `<owner>-<repo>` path convention is never parsed in the browser); `folders` itself is unchanged. There is no Terminal under All repos.
- F2.5: Given the Terminal items, then there is one Terminal view per repo, each mounted the first time its item is opened and kept mounted after (as P-terminal's tab was), each with its own Folder and Model state and its own session. Switching between items, or between repos' Terminals, ends no session. The server's cap of 3 sessions (P-terminal F2.6a) is across all repos and unchanged.

### F3: Factory-wide pages
`owner opens Repos or Settings → the page is the same as before, outside any one repo`

- F3.1: Given **Factory › Repos** and **Factory › Settings**, when opened, then they show the existing Repos and Settings pages unchanged (P3-F5, factory-repos). Neither is filtered by repo.
- F3.2: Given a token that gets `401` or no token, then the sidebar is not shown, the kept current item is cleared, and the page says what P3-F1.6 and F1.7 say.

## Approach

**Components.** Add shadcn's `sidebar` with the CLI (`npx shadcn@latest add sidebar`), used as shipped with no class overrides: `SidebarProvider`, `Sidebar variant="inset"`, `SidebarHeader`, `SidebarContent`, `SidebarGroup`/`SidebarGroupLabel`, `SidebarMenu`/`SidebarMenuItem`/`SidebarMenuButton`, `SidebarMenuBadge`, `SidebarFooter`, `SidebarInset`, `SidebarTrigger`. The CLI pulls in what it needs (for example a sheet, tooltip, skeleton and a small hook). The tab bar and the `Tabs` component are removed from `App.tsx`; the current item is app state, not a URL (the URL fragment carries only the token, P3-F1.6).

**State.** `App.tsx` keeps one value, `{ flow, repo }` (`repo: null` for All repos and the Factory pages), and passes `repo` to the views. `Graph` drops its own repo filter state and its empty message reads `No requests for <repo> yet.` when scoped. `Inbox`, `NewRequest` and `Terminal` take `repo`. The sidebar's repo list and live flags come from the existing `GET /api/repos` (polled as `NewRequest` polls it today); the Inbox counts come from `inboxItems(state, repo)`.

**First task of the slice: a spike.** The project's components wrap `@ui-sdk/react` (the `ui-sdk` base), and the stock shadcn sidebar may differ. Run `npx shadcn@latest add sidebar` for this style, read what it adds (a sheet, tooltip, skeleton, a hook and whatever packages), and measure. If it adds Radix packages that's accepted, if the CLI output can't be used as shipped the slice stops and asks. Remove `components/ui/tabs.tsx` and `@radix-ui/react-tabs` if nothing uses them afterwards.

**Size.** The last build printed 247.4 KB gzipped against P3-F6.5's 300 KB (the `npm run build:ui` output in PR #126). The spike measures the sidebar's cost. The gate is `bundleSize.ts`, which `npm install`'s `prepare` runs, so a slice over 300 KB would break the factory's install, not just the UI: if it goes over, the slice stops and asks, and lazy-loading Repos and Settings (with a loading state) is then in scope; otherwise it is not.

**Tests.** Unit (UI): the groups and their order, `aria-current`, the badge counts (including a slice issue in another repo, F2.2), collapse and current item kept in `sessionStorage` and ignored for a gone repo (F1.6), each view getting the right `repo`, one Terminal mounted per repo and kept (F2.5), the region names (F1.7). A helper `openFlow({ repo, flow })` (unit and Playwright) replaces `selectTab` and every `getByRole("tab")` and `getByRole("tabpanel")`: it clicks the item inside the group named for the repo (so two repos' "Inbox" items don't collide, and the badge in an item's name doesn't matter) and returns the region. The slice's task list is a grep for `getByRole("tab` and `selectTab` in `factory/ui/src` and `factory/ui/e2e`, and each hit is migrated; the specs known to open a tab are `terminal`, `terminal-model`, `inbox-answer-retry`, `inbox-approve`, `request`, `repos`, `repos-clone`, `repos-labels`, `repos-live`, `repos-stop`, `settings`, plus `restart`, `graph`, `open` and `App.test`, `restart.test`, `Terminal.test`. New `sidebar.spec.ts` with two watched repos: the groups, Graph and Inbox under one repo show only its rows, New request's repo is fixed, a non-live repo's items are disabled, a terminal session survives a switch and a second repo's Terminal is separate. A screenshot of the sidebar open, collapsed, and with two repos. The factory e2e (CLI) tests change only for `folderRepos`.

Rejected:
- **Keep the tabs and add a sidebar for repos:** two navigations for one app.
- **A URL per page (a router):** nothing else needs links, the fragment carries the token, and it adds a dependency.
- **A repo picker in the header instead of groups:** it hides the per-repo Inbox counts, and the owner asked for the flows grouped by repo.
- **A custom-styled sidebar:** the owner's rule is the shadcn components as shipped.

## Out of scope

- Server or API changes, new pages, or a mobile redesign beyond the component's own collapse and sheet.
- Drag to reorder repos, or hiding a repo's group.
- Search in the sidebar.

## Open questions

The owner chose to build without a spec gate on 2026-12-12, so both took the recommendation:
1. Keep the cross-repo **All repos** group (Graph, Inbox) next to the per-repo groups.
2. Repos and Settings are factory-wide items in the footer group.

## Release notes

The dashboard now has a sidebar. Each repo you watch has its own group with Graph, Inbox, New request and Terminal, so every view shows just that repo, and the Inbox count shows what's waiting on you. All repos, Repos and Settings are one click away.
