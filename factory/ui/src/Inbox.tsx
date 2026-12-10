// The Inbox tab (F3): every node that waits on the owner, across repos, oldest issue first. It holds
// no data of its own: the graph state decides what waits, and the factory's comments on each issue
// say why. A spec or plan awaiting approval offers Approve and Request changes; once acted on, the
// node is pending until the next poll and offers nothing.
import { useState } from "react";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { postAction, TokenRejected, type ActionBody } from "./lib/api.ts";

/** What a pending node shows: the action taken (F3.1, F3.10). */
const DONE_TEXT: Record<string, string> = { approve: "Approved", requestChanges: "Changes requested" };

interface Item { row: GraphRow; node: GraphNode; createdAt: string }

/**
 * F3.0: the yourTurn and blocked nodes, and those the owner just acted on (pending), oldest issue first.
 * A question has no createdAt of its own, so it sorts with its request.
 */
export function inboxItems(state: State): Item[] {
  const items = state.rows.flatMap((row) =>
    row.nodes
      .filter((node) => node.state === "yourTurn" || node.state === "blocked" || node.state === "pending")
      .map((node) => ({ row, node, createdAt: node.createdAt ?? row.nodes[0]?.createdAt ?? "" })));
  // Array sort is stable: nodes of one issue keep their lane order.
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function DocActions({ row, node, token, onActed, onRejected }: { row: GraphRow; node: GraphNode; token: string; onActed: () => void; onRejected: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (body: ActionBody) => {
    setBusy(true);
    setError(null);
    try {
      const failed = await postAction(token, body);
      if (failed === null) onActed();
      else setError(failed);
    } catch (err) {
      // F1.7: the factory restarted; the page shows that instead of this item's error.
      if (err instanceof TokenRejected) return onRejected();
      setError(`Can't reach the factory: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const issue = node.issue!;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-2">
        <button
          type="button" disabled={busy}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          onClick={() => void send({ repo: row.repo, issue, action: "approve" })}
        >
          Approve
        </button>
        <textarea
          aria-label="Changes to request" rows={2} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={`What should change in the ${node.doc}?`}
          className="min-w-64 flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm"
        />
        <button
          type="button" disabled={busy || text.trim() === ""}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
          onClick={() => void send({ repo: row.repo, issue, action: "requestChanges", text })}
        >
          Request changes
        </button>
      </div>
      {error !== null && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

function InboxItem({ row, node, token, onActed, onRejected }: { row: GraphRow; node: GraphNode; token: string; onActed: () => void; onRejected: () => void }) {
  const status = node.state === "pending" ? DONE_TEXT[node.pending ?? ""] ?? "Pending"
    : node.state === "blocked" ? "Blocked" : "Your turn";
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="font-semibold">#{row.issue} {row.title}: {node.label}</h3>
        <span className="text-xs text-slate-500">{row.repo}</span>
        <Badge variant="outline">{status}</Badge>
        {node.url !== null && (
          <a href={node.url} target="_blank" rel="noopener noreferrer" className="text-sm text-sky-700 underline">
            #{node.issue} on GitHub
          </a>
        )}
      </div>
      {node.state === "yourTurn" && node.doc !== undefined && node.issue !== null && <DocActions row={row} node={node} token={token} onActed={onActed} onRejected={onRejected} />}
    </li>
  );
}

export function Inbox({ state, token, onActed, onRejected }: { state: State; token: string; onActed: () => void; onRejected: () => void }) {
  const items = inboxItems(state);
  if (items.length === 0) return <p className="text-sm text-slate-500">Nothing waits for you.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {items.map(({ row, node }) => <InboxItem key={node.id} row={row} node={node} token={token} onActed={onActed} onRejected={onRejected} />)}
    </ul>
  );
}
