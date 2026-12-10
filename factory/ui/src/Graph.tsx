// The Graph tab (F2.3): one row per request, its nodes left to right, each with its state.
// Fixed columns, slice lanes and SVG connectors come with slice 3.
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { cn } from "@/lib/utils.ts";

const STATE_TEXT: Record<GraphNode["state"], string> = {
  done: "Done",
  running: "Running",
  yourTurn: "Your turn",
  blocked: "Blocked",
  waiting: "Waiting",
  next: "Next",
  pending: "Pending",
};

const STATE_STYLE: Record<GraphNode["state"], string> = {
  done: "border-emerald-300 bg-emerald-50 text-emerald-900",
  running: "border-sky-400 bg-sky-50 text-sky-900",
  yourTurn: "border-amber-400 bg-amber-50 text-amber-950 ring-2 ring-amber-300",
  blocked: "border-red-400 bg-red-50 text-red-900",
  waiting: "border-slate-300 bg-white text-slate-800",
  next: "border-dashed border-slate-300 bg-transparent text-slate-400",
  pending: "border-violet-300 bg-violet-50 text-violet-900",
};

function Node({ node }: { node: GraphNode }) {
  const body = (
    <>
      <span className="font-medium">{node.label}</span>
      <Badge variant="outline" className="border-current/30 text-current">{STATE_TEXT[node.state]}</Badge>
    </>
  );
  const style = cn("flex min-w-28 flex-col items-start gap-1 rounded-lg border px-3 py-2 text-sm", STATE_STYLE[node.state]);
  if (node.url === null) {
    return <span data-testid="node" data-state={node.state} className={style}>{body}</span>;
  }
  return (
    <a data-testid="node" data-state={node.state} href={node.url} target="_blank" rel="noopener noreferrer" className={cn(style, "hover:shadow-md")}>
      {body}
    </a>
  );
}

/** The line from one node to the next. */
function Connector() {
  return (
    <svg aria-hidden="true" width="24" height="12" viewBox="0 0 24 12" className="shrink-0 text-slate-300">
      <line x1="0" y1="6" x2="24" y2="6" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function Row({ row }: { row: GraphRow }) {
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-baseline gap-2">
        <h3 className="font-semibold">#{row.issue} {row.title}</h3>
        <span className="text-xs text-slate-500">{row.repo}</span>
      </div>
      <div className="flex flex-wrap items-center">
        {row.nodes.map((node, i) => (
          <span key={node.id} className="flex items-center">
            {i > 0 && <Connector />}
            <Node node={node} />
          </span>
        ))}
      </div>
    </li>
  );
}

export function Graph({ state }: { state: State }) {
  if (state.rows.length === 0) return <p className="text-sm text-slate-500">No requests yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {state.rows.map((row) => <Row key={row.id} row={row} />)}
    </ul>
  );
}
