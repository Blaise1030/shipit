// A request's page (requests-sidebar F3.1): its loop, the graph for that one row, with the current node marked. It reads the
// state the page already has and calls no route of its own.
import type { GraphRow } from "../../src/graph.ts";
import { RequestLoop } from "./Graph.tsx";
import { currentNode } from "./requests.ts";

/** `node`: a slice's node when the owner clicked the slice's row in the sidebar, else null. */
export function RequestPage({ row, node }: { row: GraphRow; node: string | null }) {
  return <RequestLoop row={row} current={currentNode(row, node)} />;
}
