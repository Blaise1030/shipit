// The page: the token (F1.6), the tab shell, and the plain 5-second refresh (F6.3).
import { useCallback, useEffect, useState } from "react";
import type { State } from "../../src/graph.ts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { Graph } from "./Graph.tsx";
import { Inbox } from "./Inbox.tsx";
import { fetchState, takeToken } from "./lib/api.ts";

/** F6.3: how often the page reads the state again. */
export const REFRESH_MS = 5_000;

function useFactoryState(token: string | null): { state: State | null; error: string | null; reload: () => void } {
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
        (err: Error) => { if (live) setError(err.message); },
      );
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { live = false; clearInterval(timer); };
  }, [token, tick]);
  return { state, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export default function App() {
  const [token] = useState(takeToken);
  const { state, error, reload } = useFactoryState(token);
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-4 p-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">shipit factory</h1>
        {state?.lastPollAt && <span className="text-xs text-slate-500">Last poll {new Date(state.lastPollAt).toLocaleTimeString()}</span>}
      </header>
      {token === null ? (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4">Open the URL that shipit-factory start printed</p>
      ) : (
        <Tabs defaultValue="graph">
          <TabsList>
            <TabsTrigger value="graph">Graph</TabsTrigger>
            <TabsTrigger value="inbox">Inbox</TabsTrigger>
          </TabsList>
          {error && <p role="status" className="text-sm text-red-700">Can't read the factory's state: {error}</p>}
          <TabsContent value="graph">
            {state ? <Graph state={state} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
          <TabsContent value="inbox">
            {state ? <Inbox state={state} token={token} onActed={reload} /> : <p className="text-sm text-slate-500">Loading…</p>}
          </TabsContent>
        </Tabs>
      )}
    </main>
  );
}
