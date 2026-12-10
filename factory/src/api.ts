// The UI's JSON API (part 3, docs/specs/2026-12-10-factory-ui.md § Approach). server.ts has already
// checked the Host, Origin and token. Reads answer from memory: no route here runs gh (F6.1).
import type { IncomingMessage, ServerResponse } from "node:http";
import { emptyState } from "./graph.ts";
import type { Factory } from "./poll.ts";
import { currentState } from "./status.ts";

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }).end(JSON.stringify(body));
}

/** GET /api/state: the state the last poll built (F6.1), with its etag as the ETag header. */
function getState(f: Factory, res: ServerResponse): void {
  const state = currentState(f) ?? emptyState(f.config.repos.map((r) => r.github));
  json(res, 200, state, { ETag: `"${state.etag}"` });
}

const ROUTES: Record<string, Partial<Record<string, (f: Factory, req: IncomingMessage, res: ServerResponse) => void | Promise<void>>>> = {
  "/api/state": { GET: (f, _req, res) => getState(f, res) },
};

export async function handleApi(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = (req.url ?? "/").split("?")[0]!;
  const route = ROUTES[path];
  if (!route) return json(res, 404, { error: "no such route" });
  const handler = route[req.method ?? ""];
  if (!handler) return json(res, 405, { error: "method not allowed" }, { Allow: Object.keys(route).join(", ") });
  await handler(f, req, res);
}
