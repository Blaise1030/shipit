// The Graph tab: one row per request or issue, its nodes in fixed columns with their state (F2.3, F2.6),
// SVG lines for its edges, a repo filter and Show finished (F2.4), and a waiting node's wait on hover (F2.5).
// A CSS grid with SVG connectors, not a graph library (owner decision 7): rows have fixed columns.
import { useId, useState } from "react";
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

/** F2.6: the columns, left to right, and each node kind's column. */
const COLUMNS = ["Request", "Questions", "Spec", "Plan", "Slices", "PRs", "Merged"] as const;
const COLUMN_OF: Record<GraphNode["kind"], number> = { request: 0, question: 1, spec: 2, plan: 3, slice: 4, issue: 4, pr: 5, merged: 6 };

/** The grid's geometry in px: the SVG lines are drawn from it, so they need no layout measuring. */
const COL_W = 136;
const GAP_X = 28;
const ROW_H = 60;
const GAP_Y = 12;
const left = (col: number) => col * (COL_W + GAP_X);
const top = (line: number) => line * (ROW_H + GAP_Y);
const GRID = { gridTemplateColumns: `repeat(${COLUMNS.length}, ${COL_W}px)`, gridAutoRows: `${ROW_H}px`, columnGap: GAP_X, rowGap: GAP_Y };

interface Place { col: number; line: number }

/**
 * Each node's column (by kind) and line within the row: questions stack in their column, slice lanes
 * stack in theirs, and a PR or merged node sits on the line of the node its edge comes from.
 */
function places(row: GraphRow): Map<string, Place> {
  const at = new Map<string, Place>();
  const from = new Map(row.edges.map(([a, b]) => [b, a]));
  let questions = 0;
  let lanes = 0;
  for (const n of row.nodes) {
    const col = COLUMN_OF[n.kind];
    if (n.kind === "question") at.set(n.id, { col, line: questions++ });
    else if (n.kind === "slice" || n.kind === "issue") at.set(n.id, { col, line: lanes++ });
    else if (n.kind === "pr" || n.kind === "merged") at.set(n.id, { col, line: at.get(from.get(n.id) ?? "")?.line ?? 0 });
    else at.set(n.id, { col, line: 0 });
  }
  return at;
}

/** An edge's line: across columns from right middle to left middle, turning halfway through the gap; within one, bottom to top. */
function path(a: Place, b: Place): string {
  if (a.col === b.col) {
    const x = left(a.col) + COL_W / 2;
    return `M${x} ${top(a.line) + ROW_H} V${top(b.line)}`;
  }
  const turn = left(b.col) - GAP_X / 2;
  return `M${left(a.col) + COL_W} ${top(a.line) + ROW_H / 2} H${turn} V${top(b.line) + ROW_H / 2} H${left(b.col)}`;
}

function Node({ node, place }: { node: GraphNode; place: Place }) {
  const [hover, setHover] = useState(false);
  const tipId = useId();
  const tip = node.state === "waiting" && node.wait !== undefined && hover;
  const body = (
    <>
      <span className="truncate font-medium">{node.label}</span>
      <Badge variant="outline" className="border-current/30 text-current">{STATE_TEXT[node.state]}</Badge>
    </>
  );
  const style = cn("flex h-full w-full flex-col items-start justify-center gap-1 overflow-hidden rounded-lg border px-3 text-sm", STATE_STYLE[node.state]);
  const common = {
    "data-testid": "node", "data-state": node.state, "data-label": node.label,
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

function Row({ row }: { row: GraphRow }) {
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
        {row.nodes.map((node) => <Node key={node.id} node={node} place={at.get(node.id)!} />)}
      </div>
    </li>
  );
}

export function Graph({ state }: { state: State }) {
  const [repo, setRepo] = useState("");
  const [finished, setFinished] = useState(false);
  if (state.rows.length === 0) return <p className="text-sm text-slate-500">No requests yet.</p>;
  const rows = state.rows.filter((r) => (repo === "" || r.repo === repo) && (finished || !r.closed));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          Repo
          <select value={repo} onChange={(e) => setRepo(e.target.value)} className="rounded-md border border-slate-300 bg-white px-2 py-1">
            <option value="">All repos</option>
            {state.repos.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={finished} onChange={(e) => setFinished(e.target.checked)} />
          Show finished
        </label>
      </div>
      <div className="overflow-x-auto">
        <div role="table" aria-label="Columns" className="px-4 pb-2 text-xs font-medium text-slate-500">
          <div role="row" className="grid" style={GRID}>
            {COLUMNS.map((c) => <span key={c} role="columnheader">{c}</span>)}
          </div>
        </div>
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
