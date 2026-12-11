// The Inbox (F3): every node that waits on the owner, across repos or in one repo (sidebar F2.2), oldest issue first. It holds
// no data of its own: the graph state decides what waits, and the factory's comments on each issue
// say why. A spec or plan awaiting approval offers Approve and Request changes, a question Answer, a
// blocked node Retry; a PR in review only links to the PR, as merging stays on GitHub. Once acted on,
// the node is pending until the next poll and offers nothing.
import { useState } from "react";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { postAction, TokenRejected, type ActionBody } from "./lib/api.ts";

/** What a pending node shows: the action taken (F3.1, F3.3, F3.4, F3.10). */
const DONE_TEXT: Record<string, string> = { approve: "Approved", requestChanges: "Changes requested", answer: "Answered", retry: "Retried" };

interface Item { row: GraphRow; node: GraphNode; createdAt: string }

/** The repo a node's issue lives in, from its GitHub URL: a slice or question may be in another repo than its row. */
function repoOf(row: GraphRow, node: GraphNode): string {
  return (node.url === null ? undefined : /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/\d+$/.exec(node.url)?.[1]) ?? row.repo;
}

/**
 * F3.0: the yourTurn and blocked nodes, and those the owner just acted on (pending), oldest issue first. With a `repo`
 * (sidebar F2.2), only those whose issue lives in it (`repoOf`: the repo an action on the node would target). A question
 * has no createdAt of its own, so it sorts with its request. The list and the sidebar's badge both read it.
 */
export function inboxItems(state: State, repo: string | null): Item[] {
  const items = state.rows.flatMap((row) =>
    row.nodes
      .filter((node) => (node.state === "yourTurn" || node.state === "blocked" || node.state === "pending") && (repo === null || repoOf(row, node) === repo))
      .map((node) => ({ row, node, createdAt: node.createdAt ?? row.nodes[0]?.createdAt ?? "" })));
  // Array sort is stable: nodes of one issue keep their lane order.
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The sidebar badge: what waits on the owner (yourTurn or blocked), not what was just acted on (pending). */
export function waitingCount(state: State, repo: string | null): number {
  return inboxItems(state, repo).filter(({ node }) => node.state !== "pending").length;
}

interface ActionProps { row: GraphRow; node: GraphNode; token: string; onActed: () => void; onRejected: () => void }

/** Sends an action on the node's issue; `error` is why it failed, word for word (F3.7, F3.8). */
function useAction({ row, node, token, onActed, onRejected }: ActionProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (action: ActionBody["action"], text?: string) => {
    setBusy(true);
    setError(null);
    try {
      const failed = await postAction(token, { repo: repoOf(row, node), issue: node.issue!, action, ...(text === undefined ? {} : { text }) });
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
  return { busy, error, send };
}

const PRIMARY = "rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50";
const SECONDARY = "rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
const TEXTAREA = "min-w-64 flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm";

function Failure({ error }: { error: string | null }) {
  return error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>;
}

/** F3.1, F3.2: a spec or plan awaiting approval. */
function DocActions(props: ActionProps) {
  const [text, setText] = useState("");
  const { busy, error, send } = useAction(props);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-2">
        <button type="button" disabled={busy} className={PRIMARY} onClick={() => void send("approve")}>Approve</button>
        <textarea
          aria-label="Changes to request" rows={2} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={`What should change in the ${props.node.doc}?`} className={TEXTAREA}
        />
        <button type="button" disabled={busy || text.trim() === ""} className={SECONDARY} onClick={() => void send("requestChanges", text)}>
          Request changes
        </button>
      </div>
      <Failure error={error} />
    </div>
  );
}

/** F3.3: an open question; the factory posts the answer on it, then adds answered. */
function AnswerAction(props: ActionProps) {
  const [text, setText] = useState("");
  const { busy, error, send } = useAction(props);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-2">
        <textarea aria-label="Answer" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answer" className={TEXTAREA} />
        <button type="button" disabled={busy || text.trim() === ""} className={PRIMARY} onClick={() => void send("answer", text)}>Answer</button>
      </div>
      <Failure error={error} />
    </div>
  );
}

/** F3.4: a blocked node; the factory does what its retry says (retryHow's rule). */
function RetryAction(props: ActionProps) {
  const { busy, error, send } = useAction(props);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-slate-700">
        Fix what{" "}
        <a href={props.node.url ?? undefined} target="_blank" rel="noopener noreferrer" className="text-sky-700 underline">the issue's latest factory comment</a>
        {" "}asks first, if anything
      </p>
      <div><button type="button" disabled={busy} className={SECONDARY} onClick={() => void send("retry")}>Retry</button></div>
      <Failure error={error} />
    </div>
  );
}

function InboxItem(props: ActionProps) {
  const { row, node } = props;
  const status = node.state === "pending" ? DONE_TEXT[node.pending ?? ""] ?? "Pending"
    : node.state === "blocked" ? "Blocked" : "Your turn";
  const canAct = node.issue !== null;
  const retry = node.state === "blocked" && node.retry !== undefined && canAct;
  // F3.5: a PR in review links to the PR, named as one; a blocked item links from its sentence instead.
  const linkText = node.kind === "pr" && node.url?.includes("/pull/") ? `${node.label} on GitHub` : `#${node.issue} on GitHub`;
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="font-semibold">#{row.issue} {row.title}: {node.label}</h3>
        <span className="text-xs text-slate-500">{row.repo}</span>
        <Badge variant="outline">{status}</Badge>
        {node.url !== null && !retry && (
          <a href={node.url} target="_blank" rel="noopener noreferrer" className="text-sm text-sky-700 underline">{linkText}</a>
        )}
      </div>
      {node.state === "yourTurn" && node.doc !== undefined && canAct && <DocActions {...props} />}
      {node.state === "yourTurn" && node.kind === "question" && canAct && <AnswerAction {...props} />}
      {node.state === "yourTurn" && node.kind === "pr" && <p className="text-sm text-slate-700">Review and merge it on GitHub.</p>}
      {retry && <RetryAction {...props} />}
    </li>
  );
}

export function Inbox({ state, repo, token, onActed, onRejected }: { state: State; repo: string | null; token: string; onActed: () => void; onRejected: () => void }) {
  const items = inboxItems(state, repo);
  if (items.length === 0) return <p className="text-sm text-slate-500">Nothing waits for you.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {items.map(({ row, node }) => <InboxItem key={node.id} row={row} node={node} token={token} onActed={onActed} onRejected={onRejected} />)}
    </ul>
  );
}
