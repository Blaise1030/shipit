// The page: the token (F1.6, F1.7), the tab shell (Graph, Inbox, Settings), and the 5-second refresh
// (F6.3) that sends the last ETag (F6.2) and stops while the tab is hidden (F6.7).
import { useCallback, useEffect, useState } from "react";
import type { State } from "../../src/graph.ts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { Graph } from "./Graph.tsx";
import { Inbox } from "./Inbox.tsx";
import { NewRequest } from "./NewRequest.tsx";
import { Repos } from "./Repos.tsx";
import { Settings } from "./Settings.tsx";
import TerminalTab from "./Terminal.tsx";
import { fetchState, takeToken, TokenRejected } from "./lib/api.ts";

/** F6.3: how often the page reads the state again. */
export const REFRESH_MS = 5_000;

/**
 * Reads the state now and every REFRESH_MS while the tab is shown (F6.3), sending the last ETag so an
 * unchanged state costs a 304 (F6.2). Hidden, it reads nothing; shown again, it reads at once and the
 * 5-second refresh starts over (F6.7). On a 401 (F1.7) it stops and calls `onRejected`.
 */
function useFactoryState(token: string | null, onRejected: () => void): { state: State | null; error: string | null; reload: () => void } {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped after an action, so the page reads the state again at once (F3.10).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (token === null) return;
    let live = true;
    // The ETag of the state this effect last got: each run starts with a full read.
    let etag: string | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => { clearInterval(timer); timer = undefined; };
    const load = () =>
      fetchState(token, etag).then(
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
  return { state, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export default function App() {
  const [token, setToken] = useState(takeToken);
  const [restarted, setRestarted] = useState(false);
  const [tab, setTab] = useState("graph");
  const [terminalOpened, setTerminalOpened] = useState(false);
  // One function for the page's life, so the refresh effect doesn't restart on every render.
  const [onRejected] = useState(() => () => { setToken(null); setRestarted(true); });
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
  const { state, error, reload } = useFactoryState(token, onRejected);
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-4 p-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">shipit factory</h1>
        {token !== null && state?.lastPollAt && <span className="text-xs text-slate-500">Last poll {new Date(state.lastPollAt).toLocaleTimeString()}</span>}
      </header>
      {token === null ? (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4">
          {restarted ? "The factory restarted: open the URL it printed" : "Open the URL that shipit-factory start printed"}
        </p>
      ) : (
        <Tabs value={tab} onValueChange={(v) => { setTab(String(v)); if (v === "terminal") setTerminalOpened(true); }}>
          <TabsList>
            <TabsTrigger value="graph">Graph</TabsTrigger>
            <TabsTrigger value="inbox">Inbox</TabsTrigger>
            <TabsTrigger value="terminal">Terminal</TabsTrigger>
            <TabsTrigger value="request">New request</TabsTrigger>
            <TabsTrigger value="repos">Repos</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          {error && <p role="status" className="text-sm text-red-700">Can't read the factory's state: {error}</p>}
          <TabsContent value="graph">
            {state ? <Graph state={state} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
          <TabsContent value="inbox">
            {state ? <Inbox state={state} token={token} onActed={reload} onRejected={onRejected} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
          {/* Kept in the page once opened, so leaving the tab doesn't end a running session. */}
          <TabsContent value="terminal" keepMounted>
            {terminalOpened && <TerminalTab token={token} onRejected={onRejected} />}
          </TabsContent>
          <TabsContent value="request">
            {state ? <NewRequest token={token} repos={state.repos} onCreated={reload} onRejected={onRejected} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
          <TabsContent value="repos">
            {state ? <Repos token={token} liveRepos={state.repos} onRejected={onRejected} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
          <TabsContent value="settings">
            <Settings token={token} onRejected={onRejected} />
          </TabsContent>
        </Tabs>
      )}
    </main>
  );
}
