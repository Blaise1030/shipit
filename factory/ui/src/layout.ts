// The Graph tab's geometry: each node's column and line within its row, and each edge's SVG path.
// The lines are drawn from this, so they need no layout measuring. Graph's Row lays out once per render.
import type { GraphNode, GraphRow } from "../../src/graph.ts";

/** F2.6: the columns, left to right, and each node kind's column. */
export const COLUMNS = ["Request", "Questions", "Spec", "Plan", "Slices", "PRs", "Merged"] as const;
const COLUMN_OF: Record<GraphNode["kind"], number> = { request: 0, question: 1, spec: 2, plan: 3, slice: 4, issue: 4, pr: 5, merged: 6 };

/** The grid's geometry in px. */
export const COL_W = 136;
const GAP_X = 28;
export const ROW_H = 60;
const GAP_Y = 12;
export const left = (col: number) => col * (COL_W + GAP_X);
export const top = (line: number) => line * (ROW_H + GAP_Y);
export const GRID = { gridTemplateColumns: `repeat(${COLUMNS.length}, ${COL_W}px)`, gridAutoRows: `${ROW_H}px`, columnGap: GAP_X, rowGap: GAP_Y };

export interface Place { col: number; line: number }

/**
 * Each node's column (by kind) and line within the row: questions stack in their column, slice lanes
 * stack in theirs, and a PR or merged node sits on the line of the node its edge comes from.
 */
export function places(row: GraphRow): Map<string, Place> {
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
export function path(a: Place, b: Place): string {
  if (a.col === b.col) {
    const x = left(a.col) + COL_W / 2;
    return `M${x} ${top(a.line) + ROW_H} V${top(b.line)}`;
  }
  const turn = left(b.col) - GAP_X / 2;
  return `M${left(a.col) + COL_W} ${top(a.line) + ROW_H / 2} H${turn} V${top(b.line) + ROW_H / 2} H${left(b.col)}`;
}
