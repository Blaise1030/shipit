// A request's page (requests-sidebar F3.1, F3.2): its loop, the graph for that one row, with the current node marked, and under
// it the action for each node that waits on the owner. It reads the state the page already has; an action is one POST to
// /api/actions, the route the Inbox used.
import type { GraphRow } from "../../src/graph.ts";
import { RequestLoop } from "./Graph.tsx";
import { RequestActions } from "./RequestActions.tsx";
import { currentNode } from "./requests.ts";

interface Props { row: GraphRow; token: string; onActed: () => void; onRejected: () => void }

/** `node`: a slice's node when the owner clicked the slice's row in the sidebar, else null. */
export function RequestPage({ row, node, token, onActed, onRejected }: Props & { node: string | null }) {
  return (
    <div className="flex flex-col gap-4">
      <RequestLoop row={row} current={currentNode(row, node)} />
      <RequestActions row={row} token={token} onActed={onActed} onRejected={onRejected} />
    </div>
  );
}
