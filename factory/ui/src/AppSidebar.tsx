// The sidebar (sidebar spec F1): All repos, a group per watched repo, then Factory. The shadcn Sidebar as shipped, `inset` variant.
import { Fragment, type ReactNode } from "react";
import { FolderGit2, Inbox as InboxIcon, Network, Settings as SettingsIcon, SquarePen, SquareTerminal } from "lucide-react";
import type { State } from "../../src/graph.ts";
import type { WatchedRepo } from "../../src/repos.ts";
import { Badge } from "@/components/ui/badge.tsx";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem,
} from "@/components/ui/sidebar.tsx";
import { waitingCount } from "./Inbox.tsx";
import { FLOW_NAME, pageName, REPO_FLOWS, type Flow, type Nav } from "./nav.ts";

/** Shown on a New request item of a repo that isn't live: `submitRequest` would refuse it (repos F1.5). */
export const NOT_LIVE = "Available after the next poll";

const ICON: Record<Flow, ReactNode> = {
  graph: <Network />, inbox: <InboxIcon />, request: <SquarePen />, terminal: <SquareTerminal />, repos: <FolderGit2 />, settings: <SettingsIcon />,
};

interface Props { nav: Nav; onNav: (nav: Nav) => void; repos: WatchedRepo[] | null; state: State | null; lastPollAt: string | null }

export function AppSidebar({ nav, onNav, repos, state, lastPollAt }: Props) {
  /** One item. `repo` is the group's repo (null for All repos and Factory); `live` false disables it (F1.3). */
  const item = (flow: Flow, repo: string | null, live = true) => {
    const active = nav.flow === flow && nav.repo === repo;
    const count = flow === "inbox" && state !== null ? waitingCount(state, repo) : 0;
    return (
      <SidebarMenuItem key={flow}>
        <SidebarMenuButton
          isActive={active} aria-current={active ? "page" : undefined} disabled={!live} tooltip={pageName({ flow, repo })}
          title={!live && flow === "request" ? NOT_LIVE : undefined}
          onClick={() => onNav({ flow, repo })}
        >
          {ICON[flow]}
          <span>{FLOW_NAME[flow]}</span>
        </SidebarMenuButton>
        {count > 0 && <SidebarMenuBadge>{count}</SidebarMenuBadge>}
      </SidebarMenuItem>
    );
  };
  const group = (name: string, label: ReactNode, items: ReactNode) => (
    <SidebarGroup role="group" aria-label={name}>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent><SidebarMenu>{items}</SidebarMenu></SidebarGroupContent>
    </SidebarGroup>
  );
  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        {/* Only icons show when collapsed (F1.5), so the title goes with the labels. */}
        <div className="flex flex-col group-data-[collapsible=icon]:hidden">
          <h1 className="px-2 text-lg font-semibold">shipit factory</h1>
          {lastPollAt !== null && <span className="px-2 text-xs text-muted-foreground">Last poll {new Date(lastPollAt).toLocaleTimeString()}</span>}
        </div>
      </SidebarHeader>
      <SidebarContent>
        {group("All repos", "All repos", <>{item("graph", null)}{item("inbox", null)}</>)}
        {(repos ?? []).map((r) => (
          <Fragment key={r.github}>
            {group(r.github, <>{r.github}{!r.live && <Badge variant="outline">waiting for the next poll</Badge>}</>, REPO_FLOWS.map((flow) => item(flow, r.github, r.live)))}
          </Fragment>
        ))}
      </SidebarContent>
      <SidebarFooter>
        {group("Factory", "Factory", <>{item("repos", null)}{item("settings", null)}</>)}
      </SidebarFooter>
    </Sidebar>
  );
}
