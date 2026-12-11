// Where the owner is in the dashboard (sidebar spec F1.4 to F1.6): one `{ flow, repo }` value, kept for the browser tab.
// `repo` is null for All repos and the Factory pages. The URL is not used: its fragment carries only the token.
import type { WatchedRepo } from "../../src/repos.ts";

export type Flow = "graph" | "inbox" | "request" | "terminal" | "repos" | "settings";
export interface Nav { flow: Flow; repo: string | null }

/** The sidebar's item names, and the page names the content region and header use. */
export const FLOW_NAME: Record<Flow, string> = {
  graph: "Graph", inbox: "Inbox", request: "New request", terminal: "Terminal", repos: "Repos", settings: "Settings",
};

/** The flows of a repo's group; All repos has Graph and Inbox; Factory has Repos and Settings. */
export const REPO_FLOWS: Flow[] = ["graph", "inbox", "request", "terminal"];
export const ALL_FLOWS: Flow[] = ["graph", "inbox"];
export const FACTORY_FLOWS: Flow[] = ["repos", "settings"];

export const HOME: Nav = { flow: "graph", repo: null };

export const NAV_KEY = "shipit-factory-nav";
export const SIDEBAR_KEY = "shipit-factory-sidebar";

/** F1.7: `<Flow>` for All repos and the Factory pages, `<owner/name> · <Flow>` for a repo. */
export const pageName = (nav: Nav): string => (nav.repo === null ? FLOW_NAME[nav.flow] : `${nav.repo} · ${FLOW_NAME[nav.flow]}`);

const isFlow = (v: unknown): v is Flow => typeof v === "string" && v in FLOW_NAME;

/** The kept current item, or null when nothing is kept or it isn't one the sidebar has. */
export function readNav(): Nav | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(NAV_KEY) ?? "null") as { flow?: unknown; repo?: unknown } | null;
    if (kept === null || !isFlow(kept.flow)) return null;
    if (kept.repo === null) return ALL_FLOWS.includes(kept.flow) || FACTORY_FLOWS.includes(kept.flow) ? { flow: kept.flow, repo: null } : null;
    return typeof kept.repo === "string" && REPO_FLOWS.includes(kept.flow) ? { flow: kept.flow, repo: kept.repo } : null;
  } catch {
    return null;
  }
}

export const writeNav = (nav: Nav): void => sessionStorage.setItem(NAV_KEY, JSON.stringify(nav));

/** F3.2: a 401 clears what was kept. */
export function clearKept(): void {
  sessionStorage.removeItem(NAV_KEY);
  sessionStorage.removeItem(SIDEBAR_KEY);
}

/**
 * F1.6: the kept item is used only if its repo is in the repo list now. Before GET /api/repos has answered (`repos` null)
 * a repo's item isn't used; a repo that is gone (Stop watching) falls back to All repos > Graph.
 */
export function usable(nav: Nav, repos: WatchedRepo[] | null): Nav {
  if (nav.repo === null) return nav;
  return repos !== null && repos.some((r) => r.github === nav.repo) ? nav : HOME;
}

export const sameNav = (a: Nav, b: Nav): boolean => a.flow === b.flow && a.repo === b.repo;
