# Factory UI: sidebar layout grouped by repo

- Status: draft
- Tracker: none yet (filed with the plan)
- Areas: `factory/ui/src/` (`App.tsx`, NEW `AppSidebar.tsx`, `Graph.tsx`, `Inbox.tsx`, `NewRequest.tsx`, `Terminal.tsx`, `components/ui/sidebar.tsx` and what it pulls in via the shadcn CLI), `factory/ui/e2e/` (specs that open a tab), `factory/AGENTS.md`
- Part 6 of the UI. Builds on [factory-ui](2026-12-10-factory-ui.md) (**P3**), [factory-terminal](2026-12-10-factory-terminal.md) and [factory-repos](2026-12-10-factory-repos.md). Ids **P3-F…** are in P3. Server and API are unchanged.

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
- F1.3: Given a watched repo, when the sidebar renders, then its group is titled `owner/name` and has four items: Graph, Inbox, New request, Terminal. Groups are in the order of `GET /api/state`'s `repos`, which is the order in `shipit.yml`. A repo that isn't live yet (P3-F5.6) has no group until it is.
- F1.4: Given an item, when the owner clicks it, then the content panel shows that view and the item is marked current (`aria-current="page"`). Only one item is current. At first load the current item is **All repos › Graph**.
- F1.5: Given the sidebar, when the owner collapses it (button or the component's keyboard shortcut), then only icons show and the panel widens; on a narrow screen it opens over the content as a sheet. The choice is kept for the browser tab (`sessionStorage`), as is the current item.

### F2: Each flow is for one repo
`owner picks a flow under a repo → the view shows only that repo`

- F2.1: Given **Graph** under a repo, when opened, then it shows only that repo's rows (P3-F2.4's filter, applied from the sidebar). Under **All repos** it shows every row. The repo dropdown in the Graph header is removed; **Show finished** stays.
- F2.2: Given **Inbox** under a repo, when opened, then it lists only that repo's items; under **All repos** every item, oldest first, as P3-F3.0 says. A repo's Inbox item in the sidebar shows a count of its `yourTurn` and `blocked` items, and **All repos › Inbox** the total. The count is omitted at 0.
- F2.3: Given **New request** under a repo, when opened, then the **Repo** field is that repo and can't be changed there (it is the page's context). A repo that isn't live is not offered (it has no group).
- F2.4: Given **Terminal** under a repo, when opened, then **Folder** lists only that repo's path and its factory worktrees (P-terminal F2.1a/b), not other repos'.
- F2.5: Given a terminal session running under one repo, when the owner opens another item, then the session keeps running and shows again when its item is reopened (the Terminal view stays mounted, as today). A session is not ended by navigation.

### F3: Factory-wide pages
`owner opens Repos or Settings → the page is the same as before, outside any one repo`

- F3.1: Given **Factory › Repos** and **Factory › Settings**, when opened, then they show the existing Repos and Settings pages unchanged (P3-F5, factory-repos). Neither is filtered by repo.
- F3.2: Given a token that gets `401` or no token, then the sidebar is not shown, and the page says what P3-F1.6 and F1.7 say.

## Approach

**Components.** Add shadcn's `sidebar` with the CLI (`npx shadcn@latest add sidebar`), used as shipped with no class overrides: `SidebarProvider`, `Sidebar variant="inset"`, `SidebarHeader`, `SidebarContent`, `SidebarGroup`/`SidebarGroupLabel`, `SidebarMenu`/`SidebarMenuItem`/`SidebarMenuButton`, `SidebarMenuBadge`, `SidebarFooter`, `SidebarInset`, `SidebarTrigger`. The CLI pulls in what it needs (for example a sheet, tooltip, skeleton and a small hook). The tab bar and the `Tabs` component are removed from `App.tsx`; the current item is app state, not a URL (the URL fragment carries only the token, P3-F1.6).

**State.** `App.tsx` keeps one value, `{ flow, repo }` (`repo: null` for **All repos** and the Factory pages), and passes `repo` to the views as a prop. `Graph` drops its own filter state. `Inbox`, `NewRequest` and `Terminal` take `repo`. The repo list for the sidebar is `state.repos`, so no new API call; the counts come from the Inbox's own filter of `state`.

**Size.** The page's JavaScript is at 247 KB gzipped against P3-F6.5's 300 KB. The sidebar adds code; the first task of the slice is to build it and measure. If the total goes over 300 KB, the slice stops and asks (the budget is the owner's), and the options are to lazy-load Repos and Settings (as Terminal already is) or to raise the budget.

**Tests.** Unit (UI): the sidebar's groups and order, current-item marking, the per-repo count, collapse state kept in `sessionStorage`, each view receiving the right `repo`. Playwright: the existing specs that click a tab by role `tab` change to the sidebar's items (`graph`, `inbox`, `settings`, `repos`, `request`, `terminal`, `open`, `fast`); a new `sidebar.spec.ts` with two watched repos checks the groups, that Graph and Inbox under one repo show only its rows, that New request's repo is fixed, and that a terminal session survives a switch. The factory e2e (CLI) tests don't change. A visual check: a screenshot of the sidebar open, collapsed, and with two repos.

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

Two decisions for the owner, each with my recommendation; confirm at this gate:
1. The cross-repo views stay as **All repos › Graph** and **Inbox** (recommended), or only per-repo views.
2. Repos and Settings are factory-wide items in the footer group (recommended), or one set of items per repo.

## Release notes

The dashboard now has a sidebar. Each repo you watch has its own group with Graph, Inbox, New request and Terminal, so every view shows just that repo, and the Inbox count shows what's waiting on you. All repos, Repos and Settings are one click away.
