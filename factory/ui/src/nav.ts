// Where the owner is in the dashboard (sidebar spec F1.4 to F1.6): one `{ flow, repo }` value, kept for the browser tab.
// `repo` is null for All repos and the Factory pages. The URL is not used: its fragment carries only the token.
import type { State } from "../../src/graph.ts";
import type { WatchedRepo } from "../../src/repos.ts";

export type Flow = "home" | "request-page" | "graph" | "inbox" | "request" | "terminal" | "repos" | "settings";
/** `row` and `node` only for a request's page (requests-sidebar F3.1): the row's id, and a slice's node when its row was clicked. */
export interface Nav { flow: Flow; repo: string | null; row?: string; node?: string | null }

/** The sidebar's item names, and the page names the content region and header use. */
export const FLOW_NAME: Record<Flow, string> = {
  home: "Home", "request-page": "Request", graph: "Graph", inbox: "Inbox", request: "New request", terminal: "Terminal", repos: "Repos", settings: "Settings",
};

/** The flows of a repo's group; All repos has Graph and Inbox; Factory has Repos and Settings. */
export const REPO_FLOWS: Flow[] = ["graph", "inbox", "request", "terminal"];
export const ALL_FLOWS: Flow[] = ["home", "graph", "inbox"];
export const FACTORY_FLOWS: Flow[] = ["repos", "settings"];

/** Home: no request open (requests-sidebar F2.5). */
export const HOME: Nav = { flow: "home", repo: null };

export const NAV_KEY = "shipit-factory-nav";
export const SIDEBAR_KEY = "shipit-factory-sidebar";

/** F1.7: `<Flow>` for All repos and the Factory pages, `<owner/name> · <Flow>` for a repo, `<owner/name> · <title>` for a request. */
export const pageName = (nav: Nav, title?: string): string => (nav.repo === null ? FLOW_NAME[nav.flow] : `${nav.repo} · ${nav.flow === "request-page" ? (title ?? FLOW_NAME[nav.flow]) : FLOW_NAME[nav.flow]}`);

const isFlow = (v: unknown): v is Flow => typeof v === "string" && v in FLOW_NAME;

/** The kept current item, or null when nothing is kept or it isn't one the sidebar has. */
export function readNav(): Nav | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(NAV_KEY) ?? "null") as { flow?: unknown; repo?: unknown; row?: unknown; node?: unknown } | null;
    if (kept === null || !isFlow(kept.flow)) return null;
    if (kept.flow === "request-page") {
      return typeof kept.repo === "string" && typeof kept.row === "string" ? { flow: "request-page", repo: kept.repo, row: kept.row, node: typeof kept.node === "string" ? kept.node : null } : null;
    }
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
 * F1.6, requests-sidebar F5.2: the kept item is used only if its repo is in the repo list now, and a request's page only
 * if its row is in the state (until the state has answered, it is kept). Before GET /api/repos has answered (`repos` null)
 * a repo's item isn't used; a repo or request that is gone falls back to Home.
 */
export function usable(nav: Nav, repos: WatchedRepo[] | null, state: State | null = null): Nav {
  if (nav.repo === null) return nav;
  if (repos === null || !repos.some((r) => r.github === nav.repo)) return HOME;
  if (nav.flow === "request-page" && state !== null && !state.rows.some((r) => r.id === nav.row && r.repo === nav.repo)) return HOME;
  return nav;
}

export const sameNav = (a: Nav, b: Nav): boolean => a.flow === b.flow && a.repo === b.repo && a.row === b.row && (a.node ?? null) === (b.node ?? null);
