// The page: the token (F1.6, F1.7), the tab shell (Graph, Inbox, Settings), and the plain 5-second refresh (F6.3).
import { useCallback, useEffect, useState } from "react";
import type { State } from "../../src/graph.ts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { Graph } from "./Graph.tsx";
import { Inbox } from "./Inbox.tsx";
import { Settings } from "./Settings.tsx";
import { fetchState, takeToken, TokenRejected } from "./lib/api.ts";

/** F6.3: how often the page reads the state again. */
export const REFRESH_MS = 5_000;

/** Reads the state now and every REFRESH_MS; on a 401 (F1.7) it stops and calls `onRejected`. */
function useFactoryState(token: string | null, onRejected: () => void): { state: State | null; error: string | null; reload: () => void } {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped after an action, so the page reads the state again at once (F3.10).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (token === null) return;
    let live = true;
    const load = () =>
      fetchState(token).then(
        (s) => { if (live) { setState(s); setError(null); } },
        (err: Error) => {
          if (!live) return;
          if (err instanceof TokenRejected) {
            live = false;
            clearInterval(timer);
            onRejected();
          } else setError(err.message);
        },
      );
    const timer = setInterval(load, REFRESH_MS);
    void load();
    return () => { live = false; clearInterval(timer); };
  }, [token, tick, onRejected]);
  return { state, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export default function App() {
  const [token, setToken] = useState(takeToken);
  const [restarted, setRestarted] = useState(false);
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
        <Tabs defaultValue="graph">
          <TabsList>
            <TabsTrigger value="graph">Graph</TabsTrigger>
            <TabsTrigger value="inbox">Inbox</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          {error && <p role="status" className="text-sm text-red-700">Can't read the factory's state: {error}</p>}
          <TabsContent value="graph">
            {state ? <Graph state={state} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
          <TabsContent value="inbox">
            {state ? <Inbox state={state} token={token} onActed={reload} onRejected={onRejected} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
          <TabsContent value="settings">
            <Settings token={token} onRejected={onRejected} />
          </TabsContent>
        </Tabs>
      )}
    </main>
  );
}
