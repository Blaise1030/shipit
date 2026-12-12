// The sidebar's request rows (requests-sidebar F2.1, F2.2, F3.1): a repo's open requests from `GET /api/state`'s rows,
// newest first, a spec with its slices nested. Only regroups what the API returns.
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";

type NodeState = GraphNode["state"];

export interface SliceItem {
  /** The slice node's id in its parent's row. */
  node: string; issue: number; title: string; state: NodeState; needsYou: boolean;
  /** F2.3: its PR node is done. */
  finished: boolean;
}
export interface RequestItem {
  /** The row's id. */
  id: string; issue: number; title: string; kind: "spec" | "task";
  /** The mark's state (the table in F2): a spec's is its first slice not done, a task's its lane's. */
  state: NodeState; needsYou: boolean; slices: SliceItem[];
  /** F2.3: the row is closed or, for a spec, every slice is finished. */
  finished: boolean;
}

/** The owner has to act: `yourTurn`, or `blocked` (F2.2). A `pending` node already has its action. */
const asksOwner = (n: GraphNode) => n.state === "yourTurn" || n.state === "blocked";
const firstOpen = (nodes: GraphNode[]): GraphNode | undefined => nodes.find((n) => n.state !== "done");

/** A row's nodes split into its feature part and one lane per slice (a slice node, then its PR and merged nodes): the order `graph.ts` featureRow builds. */
function lanes(row: GraphRow): { head: GraphNode[]; lanes: GraphNode[][] } {
  const head: GraphNode[] = [];
  const all: GraphNode[][] = [];
  for (const n of row.nodes) {
    // A `next` placeholder (kind slice, no issue yet) before any slice exists is not a slice.
    if (n.kind === "slice" && n.issue !== null) all.push([n]);
    else if (all.length > 0 && (n.kind === "pr" || n.kind === "merged")) all.at(-1)!.push(n);
    else if (all.length === 0) head.push(n);
  }
  return { head, lanes: all };
}

/** `needs you` for a request or slice: any of its nodes waits on the owner. */
function toItem(row: GraphRow): RequestItem {
  const spec = row.nodes[0]?.kind === "request";
  const { head, lanes: slices } = lanes(row);
  const sliceItems: SliceItem[] = slices.map((lane) => ({
    node: lane[0]!.id, issue: lane[0]!.issue ?? 0, title: lane[0]!.title ?? lane[0]!.label,
    state: firstOpen(lane)?.state ?? "done", needsYou: lane.some(asksOwner), finished: lane.find((n) => n.kind === "pr")?.state === "done",
  }));
  const finished = row.closed || (spec && sliceItems.length > 0 && sliceItems.every((s) => s.finished));
  const own = spec ? head : row.nodes;
  const state = spec && sliceItems.length > 0 ? (sliceItems.find((s) => s.state !== "done")?.state ?? "done") : (firstOpen(own)?.state ?? "done");
  return { id: row.id, issue: row.issue, title: row.title, kind: spec ? "spec" : "task", state, needsYou: row.nodes.some(asksOwner), slices: sliceItems, finished };
}

/** F2.1, F2.3: `repo`'s open requests, newest first; with `showFinished`, the finished requests and slices too. */
export function requestsFor(state: State, repo: string, showFinished = false): RequestItem[] {
  return state.rows
    .filter((r) => r.repo === repo)
    .sort((a, b) => (b.nodes[0]?.createdAt ?? "").localeCompare(a.nodes[0]?.createdAt ?? "") || b.issue - a.issue)
    .map(toItem)
    .filter((r) => showFinished || !r.finished)
    .map((r) => (showFinished ? r : { ...r, slices: r.slices.filter((x) => !x.finished) }));
}

/**
 * F3.1: the node the page marks. A slice row opens its parent with `node` set to that slice's node; otherwise the
 * first node that is neither done nor `next`, or the last when there is none.
 */
export function currentNode(row: GraphRow, node: string | null): string | null {
  if (node !== null && row.nodes.some((n) => n.id === node)) return node;
  return (row.nodes.find((n) => n.state !== "done" && n.state !== "next") ?? row.nodes.at(-1))?.id ?? null;
}
