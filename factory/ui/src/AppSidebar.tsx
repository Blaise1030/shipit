// The sidebar (sidebar spec F1, requests-sidebar F2): a group per watched repo, then Factory. The shadcn Sidebar as shipped, `inset` variant.
import { Fragment, useState, type ReactNode } from "react";
import { Check, Circle, FolderGit2, Settings as SettingsIcon, SquareTerminal, LoaderCircle } from "lucide-react";
import type { State } from "../../src/graph.ts";
import type { WatchedRepo } from "../../src/repos.ts";
import { Badge } from "@/components/ui/badge.tsx";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from "@/components/ui/sidebar.tsx";
import { FLOW_NAME, pageName, type Flow, type Nav } from "./nav.ts";
import { requestsFor, type RequestItem, type SliceItem } from "./requests.ts";

/** Shown on a New request item of a repo that isn't live: `submitRequest` would refuse it (repos F1.5). */
export const NOT_LIVE = "Available after the next poll";

const ICON: Record<Flow, ReactNode> = {
  home: null, "request-page": null, request: null, terminal: <SquareTerminal />, repos: <FolderGit2 />, settings: <SettingsIcon />,
};

/** The mark for a state (requests-sidebar F2): a spinner, a grey or amber dot, or a check. */
function Mark({ state }: { state: RequestItem["state"] }) {
  const mark = state === "running" ? "spinner" : state === "done" ? "check" : state === "yourTurn" || state === "blocked" ? "amber" : "grey";
  const icon = mark === "spinner" ? <LoaderCircle className="size-4 animate-spin" /> : mark === "check" ? <Check className="size-4" /> : <Circle className={mark === "amber" ? "size-3 fill-amber-500 text-amber-500" : "size-3 fill-muted-foreground text-muted-foreground"} />;
  return <span aria-hidden="true" data-mark={mark} data-state={state} className="flex size-4 shrink-0 items-center justify-center">{icon}</span>;
}

const NEEDS_YOU = "needs you";

interface Props { nav: Nav; onNav: (nav: Nav) => void; repos: WatchedRepo[] | null; state: State | null; lastPollAt: string | null }

export function AppSidebar({ nav, onNav, repos, state, lastPollAt }: Props) {
  /** F2.3: the repos whose group lists its finished requests. */
  const [showFinished, setShowFinished] = useState<string[]>([]);
  /** One item. `repo` is the group's repo (null for Factory); `live` false disables it (F1.3). */
  const item = (flow: Flow, repo: string | null, live = true) => {
    const active = nav.flow === flow && nav.repo === repo;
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
      </SidebarMenuItem>
    );
  };
  /** F2.1, F2.2: a request's row, with its slices nested under it (always shown), and the `needs you` badge. */
  const requestRow = (repo: string, r: RequestItem) => {
    const open = nav.flow === "request-page" && nav.row === r.id;
    const slice = (x: SliceItem) => {
      const active = open && nav.node === x.node;
      return (
        <SidebarMenuSubItem key={x.node}>
          <SidebarMenuSubButton
            render={<button type="button" />} aria-label={x.title} aria-describedby={x.needsYou ? `${x.node}:needs` : undefined} isActive={active} aria-current={active ? "page" : undefined}
            onClick={() => onNav({ flow: "request-page", repo, row: r.id, node: x.node })}
          >
            <Mark state={x.state} />
            <span className="min-w-0 flex-1 truncate">{x.title}</span>
            {x.needsYou && <Badge id={`${x.node}:needs`} variant="outline">{NEEDS_YOU}</Badge>}
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      );
    };
    const active = open && (nav.node ?? null) === null;
    return (
      <SidebarMenuItem key={r.id}>
        <SidebarMenuButton isActive={active} tooltip={r.title} aria-current={active ? "page" : undefined} onClick={() => onNav({ flow: "request-page", repo, row: r.id, node: null })}>
          <Mark state={r.state} />
          <span>{r.title}</span>
        </SidebarMenuButton>
        {r.needsYou && <SidebarMenuBadge>{NEEDS_YOU}</SidebarMenuBadge>}
        {r.slices.length > 0 && <SidebarMenuSub>{r.slices.map(slice)}</SidebarMenuSub>}
      </SidebarMenuItem>
    );
  };
  /** F2.1: the group's first row, which opens the request form for the repo. */
  const newRequest = (repo: string, live: boolean) => (
    <SidebarMenuItem key="new">
      <SidebarMenuButton disabled={!live} tooltip="+ New request" title={!live ? NOT_LIVE : undefined} onClick={() => onNav({ flow: "request", repo })}>
        <span>+ New request</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
  /** F2.3: the group's last row, shown when it has finished requests or slices (or the toggle is on, to turn it off). */
  const finishedToggle = (repo: string) => {
    const on = showFinished.includes(repo);
    if (state === null || (!on && !requestsFor(state, repo, true).some((r) => r.finished || r.slices.some((x) => x.finished)))) return [];
    return [
      <SidebarMenuItem key="finished">
        <SidebarMenuButton aria-pressed={on} tooltip="Show finished" onClick={() => setShowFinished((l) => (on ? l.filter((x) => x !== repo) : [...l, repo]))}>
          <span>Show finished</span>
        </SidebarMenuButton>
      </SidebarMenuItem>,
    ];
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
        {(repos ?? []).map((r) => (
          <Fragment key={r.github}>
            {group(r.github, <>{r.github}{!r.live && <Badge variant="outline">waiting for the next poll</Badge>}</>, [newRequest(r.github, r.live), ...(state === null ? [] : requestsFor(state, r.github, showFinished.includes(r.github)).map((q) => requestRow(r.github, q))), ...finishedToggle(r.github), item("terminal", r.github, r.live)])}
          </Fragment>
        ))}
      </SidebarContent>
      <SidebarFooter>
        {group("Factory", "Factory", <>{item("repos", null)}{item("settings", null)}</>)}
      </SidebarFooter>
    </Sidebar>
  );
}
