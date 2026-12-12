// The page: the token (F1.6, F1.7), the sidebar shell (docs/specs/2026-12-12-factory-sidebar.md), and the 5-second
// refresh (F6.3) that sends the last ETag (F6.2) and stops while the tab is hidden (F6.7).
import { useCallback, useEffect, useRef, useState } from "react";
import type { State } from "../../src/graph.ts";
import type { WatchedRepo } from "../../src/repos.ts";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar.tsx";
import { AppSidebar } from "./AppSidebar.tsx";
import { clearKept, HOME, pageName, readNav, sameNav, SIDEBAR_KEY, usable, writeNav, type Nav } from "./nav.ts";
import { Graph } from "./Graph.tsx";
import { Inbox } from "./Inbox.tsx";
import { NewRequest } from "./NewRequest.tsx";
import { RequestPage } from "./RequestPage.tsx";
import { Settings } from "./Settings.tsx";
import TerminalTab from "./Terminal.tsx";
import { fetchRepos, fetchState, takeToken, TokenRejected } from "./lib/api.ts";

/** F6.3: how often the page reads the state again. */
export const REFRESH_MS = 5_000;

/**
 * Reads the state now and every REFRESH_MS while the tab is shown (F6.3), sending the last ETag so an
 * unchanged state costs a 304 (F6.2). Hidden, it reads nothing; shown again, it reads at once and the
 * 5-second refresh starts over (F6.7). On a 401 (F1.7) it stops and calls `onRejected`.
 */
function useFactoryState(token: string | null, onRejected: () => void): { state: State | null; repos: WatchedRepo[] | null; setRepos: (update: (list: WatchedRepo[]) => WatchedRepo[]) => void; error: string | null; reload: () => void } {
  const [state, setState] = useState<State | null>(null);
  // The watched repos from GET /api/repos (sidebar F1.3), read with the state; null until the first answer.
  const [repos, setRepos] = useState<WatchedRepo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped after an action, so the page reads the state again at once (F3.10).
  const [tick, setTick] = useState(0);
  // Counts local changes to the repo list: a read that began before one is stale and must not undo it.
  const changes = useRef(0);
  useEffect(() => {
    if (token === null) { setRepos(null); return; }
    let live = true;
    // The ETag of the state this effect last got: each run starts with a full read.
    let etag: string | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => { clearInterval(timer); timer = undefined; };
    const load = () => {
      // The sidebar's groups: a failed read keeps the last list; a 401 is handled by the state read beside it.
      const began = changes.current;
      void fetchRepos(token).then((list) => { if (live && changes.current === began) setRepos(list); }, () => {});
      return fetchState(token, etag).then(
        (read) => {
          if (!live) return;
          setError(null);
          if (read === "unchanged") return;
          etag = read.etag;
          setState(read.state);
        },
        (err: Error) => {
          if (!live) return;
          if (err instanceof TokenRejected) {
            live = false;
            stop();
            document.removeEventListener("visibilitychange", onVisibility);
            onRejected();
          } else setError(err.message);
        },
      );
    };
    const start = () => {
      if (timer !== undefined) return;
      void load();
      timer = setInterval(load, REFRESH_MS);
    };
    function onVisibility() {
      if (document.visibilityState === "hidden") stop();
      else start();
    }
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState !== "hidden") start();
    return () => { live = false; stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [token, tick, onRejected]);
  // An add, a stop or a label check shows in the sidebar at once, without waiting for the next read.
  const changeRepos = useCallback((update: (list: WatchedRepo[]) => WatchedRepo[]) => { changes.current++; setRepos((list) => (list === null ? list : update(list))); }, []);
  return { state, repos, setRepos: changeRepos, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export default function App() {
  const [token, setToken] = useState(takeToken);
  const [restarted, setRestarted] = useState(false);
  // F1.5, F1.6: the current item and the collapse choice are kept for the browser tab. A kept item whose repo isn't in the list is not used.
  const [nav, setNav] = useState<Nav>(() => readNav() ?? HOME);
  const [sidebarOpen, setSidebarOpen] = useState(() => sessionStorage.getItem(SIDEBAR_KEY) !== "closed");
  // F2.5: the repos whose Terminal has been opened: each stays mounted, so leaving it ends no session.
  const [terminals, setTerminals] = useState<string[]>([]);
  // One function for the page's life, so the refresh effect doesn't restart on every render.
  const [onRejected] = useState(() => () => { clearKept(); setNav(HOME); setTerminals([]); setToken(null); setRestarted(true); });
  // Opening the newly printed URL in this tab changes only the fragment, so the page doesn't reload: take its token here.
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.startsWith("#token=")) return;
      setToken(takeToken());
      setRestarted(false);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const { state, repos, setRepos, error, reload } = useFactoryState(token, onRejected);
  const current = usable(nav, repos, state);
  // Once the list has answered, a kept item whose repo is gone is replaced for good (F1.6).
  useEffect(() => { if (repos !== null && !sameNav(current, nav)) { setNav(current); writeNav(current); } }, [repos, current, nav]);
  useEffect(() => {
    if (current.flow === "terminal" && current.repo !== null && !terminals.includes(current.repo)) setTerminals((t) => [...t, current.repo!]);
  }, [current, terminals]);
  const go = useCallback((to: Nav) => { setNav(to); writeNav(to); }, []);
  const toggle = useCallback((open: boolean) => { setSidebarOpen(open); sessionStorage.setItem(SIDEBAR_KEY, open ? "open" : "closed"); }, []);

  if (token === null) {
    return (
      <main className="mx-auto flex max-w-6xl flex-col gap-4 p-6">
        <h1 className="text-xl font-semibold">shipit factory</h1>
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4">
          {restarted ? "The factory restarted: open the URL it printed" : "Open the URL that shipit-factory start printed"}
        </p>
      </main>
    );
  }
  const loading = <p className="text-sm text-slate-500">Loading…</p>;
  const view = (() => {
    switch (current.flow) {
      case "home": return <p className="text-sm text-slate-500">Pick a request or add a repository.</p>;
      case "request-page": {
        const row = state?.rows.find((r) => r.id === current.row);
        return row ? <RequestPage row={row} node={current.node ?? null} /> : loading;
      }
      case "graph": return state ? <Graph state={state} repo={current.repo} /> : loading;
      case "inbox": return state ? <Inbox state={state} repo={current.repo} token={token} onActed={reload} onRejected={onRejected} /> : loading;
      case "request": return current.repo !== null ? <NewRequest repo={current.repo} token={token} onCreated={reload} onRejected={onRejected} /> : loading;
      case "settings": return <Settings token={token} onRejected={onRejected} />;
      case "terminal": return null; // below: kept mounted per repo
    }
  })();
  const name = pageName(current, state?.rows.find((r) => r.id === current.row)?.title);
  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={toggle}>
      <AppSidebar nav={current} onNav={go} repos={repos} state={state} lastPollAt={state?.lastPollAt ?? null} token={token} onRepos={setRepos} onRejected={onRejected} />
      <SidebarInset className="md:border">
        <header className="flex items-center gap-2 p-4">
          <SidebarTrigger />
          <h2 className="text-lg font-semibold">{name}</h2>
        </header>
        <div className="flex flex-col gap-4 p-4 pt-0">
          {error && <p role="status" className="text-sm text-red-700">Can't read the factory's state: {error}</p>}
          {current.flow !== "terminal" && <div key={current.repo ?? ""} role="region" aria-label={name}>{view}</div>}
          {/* Kept in the page once opened, so leaving the item doesn't end a running session (F2.5). */}
          {terminals.filter((r) => repos?.some((w) => w.github === r)).map((r) => (
            <div key={r} role="region" aria-label={`${r} · Terminal`} hidden={!(current.flow === "terminal" && current.repo === r)}>
              <TerminalTab repo={r} token={token} onRejected={onRejected} />
            </div>
          ))}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
