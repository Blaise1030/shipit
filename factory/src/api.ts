// The UI's JSON API (part 3, docs/specs/2026-12-10-factory-ui.md § Approach). server.ts has already
// checked the Host, Origin and token. Reads answer from memory: no read runs gh (F6.1). The routes that
// do run gh are the writes, GET /api/github/repos, POST /api/repos and POST /api/repos/labels (the Repos tab: repos spec F4.3). DELETE /api/repos/<owner>/<name> runs none.
// Writes go through actions.ts, settings through settings.ts and the repo list through repos.ts.
import type { IncomingMessage, ServerResponse } from "node:http";
import { act } from "./actions.ts";
import { emptyState } from "./graph.ts";
import type { Factory } from "./poll.ts";
import { addRepo, catalogOf, createLabelsFor, findClones, isRepoName, listGithubRepos, removeRepo, watchedRepos } from "./repos.ts";
import { createRequest } from "./requests.ts";
import { busyRepos, readSettings, writeSettings, type Settings } from "./settings.ts";
import { currentState } from "./status.ts";
import type { Terminals } from "./terminal.ts";

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }).end(JSON.stringify(body));
}

/** Whether an If-None-Match header names `etag` (a quoted tag, weak or not, in a list) or is `*`. */
function matches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (ifNoneMatch === undefined) return false;
  return ifNoneMatch.split(",").some((tag) => {
    const t = tag.trim();
    return t === "*" || t.replace(/^W\//, "") === etag;
  });
}

/**
 * GET /api/state: the state the last poll built (F6.1), with its etag as the ETag header. When the page
 * sends the etag it last got and the state hasn't changed since, 304 with no body (F6.2).
 */
function getState(f: Factory, req: IncomingMessage, res: ServerResponse): void {
  const state = currentState(f) ?? emptyState(f.config.repos.map((r) => r.github));
  const etag = `"${state.etag}"`;
  if (matches(req.headers["if-none-match"], etag)) return void res.writeHead(304, { ETag: etag, "Cache-Control": "no-store" }).end();
  json(res, 200, state, { ETag: etag });
}

/** The largest body a write takes: an action's text is at most 60,000 characters. */
const MAX_BODY = 256 * 1024;

/** POST /api/requests takes more (images spec): 5 images of 5 MB are about 33.3 MB in base64, plus room for the JSON. */
const MAX_REQUEST_BODY = 36 * 1024 * 1024;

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
async function readJson(req: IncomingMessage, max: number): Promise<unknown> {
  const type = (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json") throw new BodyError(415, "Content-Type must be application/json");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) throw new BodyError(413, "body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new BodyError(400, "body must be JSON");
  }
}

/** The body, or null once it has answered 415, 413 or 400 for a body it can't take. */
async function bodyOf(req: IncomingMessage, res: ServerResponse, max = MAX_BODY): Promise<{ body: unknown } | null> {
  try {
    return { body: await readJson(req, max) };
  } catch (err) {
    if (err instanceof BodyError) {
      json(res, err.status, { error: err.message });
      return null;
    }
    throw err;
  }
}

/** The shipit.yml `start` read: settings read and write that file. */
function configFile(f: Factory, res: ServerResponse): string | null {
  if (f.configPath === undefined) json(res, 404, { error: "no shipit.yml" });
  return f.configPath ?? null;
}

/** GET /api/settings (F5.1): the settings in shipit.yml now, and no other field (F5.7). */
function getSettings(f: Factory, res: ServerResponse): void {
  const file = configFile(f, res);
  if (file !== null) json(res, 200, readSettings(file));
}

/** PUT /api/settings (F5.2, F5.3, F5.5): 204 once written, or 400 with each error by field path and the file unchanged. */
async function putSettings(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const file = configFile(f, res);
  if (file === null) return;
  const got = await bodyOf(req, res);
  if (got === null) return;
  const saved = writeSettings(file, got.body as Settings, busyRepos(f));
  if (!saved.ok) return json(res, 400, { errors: saved.errors });
  f.log(`Settings saved to ${file}`);
  res.writeHead(204, { "Cache-Control": "no-store" }).end();
}

/** POST /api/actions (F3): 204, 400, 409 { stage, wait } or 502; any other gh failure is a 502 with its first line. */
async function postAction(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const got = await bodyOf(req, res);
  if (got === null) return;
  let reply;
  try {
    reply = await act(f, got.body);
  } catch (err) {
    const why = (err as Error).message.split("\n")[0]!;
    f.warn(`UI action failed: ${why}`);
    return json(res, 502, { error: why });
  }
  if (reply.status === 204) return void res.writeHead(204, { "Cache-Control": "no-store" }).end();
  json(res, reply.status, reply.body);
}

/** POST /api/requests (F4, terminal F1, images): 201 with the new issue's number and link, 400, 422 or 502; 413 over 36 MB. */
async function postRequest(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const got = await bodyOf(req, res, MAX_REQUEST_BODY);
  if (got === null) return;
  const reply = await createRequest(f, got.body);
  json(res, reply.status, reply.body);
}

/** GET /api/repos (repos F1.1, F1.5): the watched repos and their state, from shipit.yml and the last checks; no gh. */
function getRepos(f: Factory, res: ServerResponse): void {
  if (configFile(f, res) !== null) json(res, 200, watchedRepos(f));
}

/** GET /api/github/repos (repos F1.2, F1.4): your other GitHub repos, or 502 with gh's message word for word. */
async function getGithubRepos(f: Factory, res: ServerResponse): Promise<void> {
  const file = configFile(f, res);
  if (file === null) return;
  try {
    json(res, 200, await listGithubRepos(catalogOf(f), readSettings(file).repos.map((r) => r.github)));
  } catch (err) {
    const why = (err as Error).message;
    f.warn(`UI: listing GitHub repos failed: ${why}`);
    json(res, 502, { error: why });
  }
}

/** POST /api/repos (repos F2.4, F2.5): 201 with the repo and its state, 400 naming the field, or 502. */
async function postRepo(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const got = await bodyOf(req, res);
  if (got === null) return;
  const reply = await addRepo(f, got.body);
  json(res, reply.status, reply.body);
}

/** GET /api/clones?github=owner/name (repos F2.2): the folders that are clones of that repo, at most 3; 400 for a malformed name. */
async function getClones(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const github = new URL(req.url ?? "/", "http://localhost").searchParams.get("github");
  if (github === null || !isRepoName(github)) return json(res, 400, { field: "github", error: "github: must be owner/name" });
  json(res, 200, { folders: await findClones(f, github) });
}

/** POST /api/repos/labels (repos F2.6): 200 with the labels created and the new state, 400 naming the field, 409 or 502. */
async function postRepoLabels(f: Factory, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const got = await bodyOf(req, res);
  if (got === null) return;
  const reply = await createLabelsFor(f, got.body);
  json(res, reply.status, reply.body);
}

/** DELETE /api/repos/<owner>/<name> (repos F3.1, F3.2): 200 once removed, 400 for a malformed name, 404, or 409 with the reason. */
function deleteRepo(f: Factory, path: string, res: ServerResponse): void {
  let github: string;
  try {
    github = decodeURIComponent(path.slice(REPO_PREFIX.length));
  } catch {
    return json(res, 400, { field: "github", error: "github: must be owner/name" });
  }
  const reply = removeRepo(f, github);
  json(res, reply.status, reply.body);
}

/** GET /api/terminal: what the Terminal tab shows (F2.1a, F2.7). */
async function getTerminal(t: Terminals, res: ServerResponse): Promise<void> {
  json(res, 200, await t.info());
}

/** POST /api/terminal (F2.2, F2.6a, F3.3, F3.5): a session's id, or 400, 429 or 503. */
async function postTerminal(t: Terminals, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const got = await bodyOf(req, res);
  if (got === null) return;
  const reply = await t.create(got.body);
  json(res, reply.status, reply.body);
}

type Handler = (f: Factory, req: IncomingMessage, res: ServerResponse, t: Terminals) => void | Promise<void>;
const ROUTES: Record<string, Partial<Record<string, Handler>>> = {
  "/api/terminal": { GET: (_f, _req, res, t) => getTerminal(t, res), POST: (_f, req, res, t) => postTerminal(t, req, res) },
  "/api/state": { GET: getState },
  "/api/requests": { POST: postRequest },
  "/api/actions": { POST: postAction },
  "/api/repos": { GET: (f, _req, res) => getRepos(f, res), POST: postRepo },
  "/api/clones": { GET: getClones },
  "/api/repos/labels": { POST: postRepoLabels },
  "/api/github/repos": { GET: (f, _req, res) => getGithubRepos(f, res) },
  "/api/settings": { GET: (f, _req, res) => getSettings(f, res), PUT: putSettings },
};

const REPO_PREFIX = "/api/repos/";

export async function handleApi(f: Factory, req: IncomingMessage, res: ServerResponse, terminals: Terminals): Promise<void> {
  const path = (req.url ?? "/").split("?")[0]!;
  if (path.startsWith(REPO_PREFIX) && !Object.hasOwn(ROUTES, path)) {
    if (req.method !== "DELETE") return json(res, 405, { error: "method not allowed" }, { Allow: "DELETE" });
    return deleteRepo(f, path, res);
  }
  const route = ROUTES[path];
  if (!route) return json(res, 404, { error: "no such route" });
  const handler = route[req.method ?? ""];
  if (!handler) return json(res, 405, { error: "method not allowed" }, { Allow: Object.keys(route).join(", ") });
  await handler(f, req, res, terminals);
}
