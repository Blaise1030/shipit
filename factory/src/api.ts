// The UI's JSON API (part 3, docs/specs/2026-12-10-factory-ui.md § Approach). server.ts has already
// checked the Host, Origin and token. Reads answer from memory: no read runs gh (F6.1). Writes go
// through actions.ts.
import type { IncomingMessage, ServerResponse } from "node:http";
import { act } from "./actions.ts";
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

/** The largest body a write takes: an action's text is at most 60,000 characters. */
const MAX_BODY = 256 * 1024;

class BodyError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * The request's JSON body. Only `application/json`: a cross-site form can't send it, and a cross-site
 * fetch needs a preflight this server never answers. Too big: 413; not JSON: 400.
 */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const type = (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json") throw new BodyError(415, "Content-Type must be application/json");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new BodyError(413, "body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new BodyError(400, "body must be JSON");
  }
}

/** POST /api/actions (F3): 204, 400, 409 { stage, wait } or 502; any other gh failure is a 502 with its first line. */
async function postAction(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: unknown;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err instanceof BodyError) return json(res, err.status, { error: err.message });
    throw err;
  }
  let reply;
  try {
    reply = await act(f, body);
  } catch (err) {
    const why = (err as Error).message.split("\n")[0]!;
    f.warn(`UI action failed: ${why}`);
    return json(res, 502, { error: why });
  }
  if (reply.status === 204) return void res.writeHead(204, { "Cache-Control": "no-store" }).end();
  json(res, reply.status, reply.body);
}

const ROUTES: Record<string, Partial<Record<string, (f: Factory, req: IncomingMessage, res: ServerResponse) => void | Promise<void>>>> = {
  "/api/state": { GET: (f, _req, res) => getState(f, res) },
  "/api/actions": { POST: postAction },
};

export async function handleApi(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = (req.url ?? "/").split("?")[0]!;
  const route = ROUTES[path];
  if (!route) return json(res, 404, { error: "no such route" });
  const handler = route[req.method ?? ""];
  if (!handler) return json(res, 405, { error: "method not allowed" }, { Allow: Object.keys(route).join(", ") });
  await handler(f, req, res);
}
