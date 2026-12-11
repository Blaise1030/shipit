// The Graph tab: one row per request or issue, its nodes in fixed columns with their state (F2.3, F2.6),
// SVG lines for its edges, one repo or all of them and Show finished (F2.4, sidebar F2.1), and a waiting node's wait on hover (F2.5).
// A CSS grid with SVG connectors, not a graph library (owner decision 7): rows have fixed columns.
import { memo, useId, useState } from "react";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { cn } from "@/lib/utils.ts";
import { COL_W, COLUMNS, GRID, left, path, places, ROW_H, top, type Place } from "./layout.ts";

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

function Node({ node, place, current }: { node: GraphNode; place: Place; current: boolean }) {
  const [hover, setHover] = useState(false);
  const tipId = useId();
  const tip = node.state === "waiting" && node.wait !== undefined && hover;
  const body = (
    <>
      <span className="truncate font-medium">{node.label}</span>
      <Badge variant="outline" className="border-current/30 text-current">{STATE_TEXT[node.state]}</Badge>
    </>
  );
  const style = cn("flex h-full w-full flex-col items-start justify-center gap-1 overflow-hidden rounded-lg border px-3 text-sm", STATE_STYLE[node.state], current && "outline-2 outline-offset-2 outline-slate-900");
  const common = {
    "data-testid": "node", "data-state": node.state, "data-label": node.label,
    // The request page's current node (requests-sidebar F3.1).
    ...(current ? { "data-current": "true", "aria-current": "step" as const } : {}),
    style: { gridColumnStart: place.col + 1, gridRowStart: place.line + 1 },
    onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false), onFocus: () => setHover(true), onBlur: () => setHover(false),
    ...(tip ? { "aria-describedby": tipId } : {}),
  };
  const tooltip = tip && (
    <span role="tooltip" id={tipId} className="absolute top-full left-0 z-10 mt-1 w-max max-w-xs rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow-lg">
      {node.wait}
    </span>
  );
  if (node.url === null) {
    return <span {...common} tabIndex={node.wait !== undefined ? 0 : undefined} className={cn(style, "relative")}>{body}{tooltip}</span>;
  }
  return (
    <a {...common} href={node.url} target="_blank" rel="noopener noreferrer" className={cn(style, "relative overflow-visible hover:shadow-md")}>
      {body}
      {tooltip}
    </a>
  );
}

/**
 * F6.6: a row re-renders only when its id or fingerprint changes. Each refresh parses a new State, so
 * every row is a new object; the fingerprint, a hash of the whole row, says whether it changed.
 */
const Row = memo(RowView, (a, b) => a.row.id === b.row.id && a.row.fingerprint === b.row.fingerprint && a.current === b.current);

/** `current`: the id of the node the request page marks (requests-sidebar F3.1), if any. */
function RowView({ row, current = null }: { row: GraphRow; current?: string | null }) {
  const at = places(row);
  const lines = Math.max(1, ...[...at.values()].map((p) => p.line + 1));
  const width = left(COLUMNS.length - 1) + COL_W;
  const height = top(lines - 1) + ROW_H;
  return (
    <li className={cn("flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm", row.closed && "opacity-60")}>
      <div className="flex items-baseline gap-2">
        <h3 className="font-semibold">#{row.issue} {row.title}</h3>
        <span className="text-xs text-slate-500">{row.repo}</span>
        {row.closed && <Badge variant="outline">Finished</Badge>}
      </div>
      <div className="relative grid" style={GRID}>
        <svg aria-hidden="true" width={width} height={height} className="pointer-events-none absolute top-0 left-0 text-slate-300">
          {row.edges.map(([a, b]) => {
            const from = at.get(a);
            const to = at.get(b);
            if (!from || !to) return null;
            return <path key={`${a}->${b}`} data-edge={`${a}->${b}`} d={path(from, to)} fill="none" stroke="currentColor" strokeWidth="2" />;
          })}
        </svg>
        {row.nodes.map((node) => <Node key={node.id} node={node} place={at.get(node.id)!} current={node.id === current} />)}
      </div>
    </li>
  );
}

function ColumnHeaders() {
  return (
    <div role="table" aria-label="Columns" className="px-4 pb-2 text-xs font-medium text-slate-500">
      <div role="row" className="grid" style={GRID}>
        {COLUMNS.map((c) => <span key={c} role="columnheader">{c}</span>)}
      </div>
    </div>
  );
}

/** A request's loop (requests-sidebar F3.1): the graph for one row, with `current` marked. */
export function RequestLoop({ row, current }: { row: GraphRow; current: string | null }) {
  return (
    <div className="overflow-x-auto">
      <ColumnHeaders />
      <ul className="flex w-max flex-col gap-3"><Row row={row} current={current} /></ul>
    </div>
  );
}

/** `repo`: the sidebar's repo (sidebar F2.1), or null for All repos. */
export function Graph({ state, repo }: { state: State; repo: string | null }) {
  const [finished, setFinished] = useState(false);
  const scoped = state.rows.filter((r) => repo === null || r.repo === repo);
  if (scoped.length === 0) return <p className="text-sm text-slate-500">{repo === null ? "No requests yet." : `No requests for ${repo} yet.`}</p>;
  const rows = scoped.filter((r) => finished || !r.closed);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={finished} onChange={(e) => setFinished(e.target.checked)} />
          Show finished
        </label>
      </div>
      <div className="overflow-x-auto">
        <ColumnHeaders />
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">{finished ? "No rows match." : "No open rows. Show finished to see the rest."}</p>
        ) : (
          <ul className="flex w-max flex-col gap-3">
            {rows.map((row) => <Row key={row.id} row={row} />)}
          </ul>
        )}
      </div>
    </div>
  );
}
