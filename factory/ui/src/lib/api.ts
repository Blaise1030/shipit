// The page's side of the start token (F1.6), its reads (state, settings) and its writes (actions, settings).
import type { State } from "../../../src/graph.ts";
import type { ListedRepo, WatchedRepo } from "../../../src/repos.ts";
import type { Settings } from "../../../src/settings.ts";

export const TOKEN_KEY = "shipit-token";

/**
 * The start token: moved from the URL fragment (`#token=…`, as `start` prints it) to sessionStorage,
 * and the fragment removed from the address bar, so it isn't left in history or a shared screenshot.
 * Without one in the fragment, the one sessionStorage kept from an earlier load; else null.
 */
export function takeToken(): string | null {
  const fromUrl = /^#token=([0-9a-f]+)$/.exec(window.location.hash)?.[1];
  if (fromUrl !== undefined) {
    sessionStorage.setItem(TOKEN_KEY, fromUrl);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return sessionStorage.getItem(TOKEN_KEY);
}

/**
 * F1.7: the server answered 401 to the token, so the factory restarted with a new one. The old token
 * is already gone from sessionStorage when this is thrown.
 */
export class TokenRejected extends Error {
  constructor() {
    super("The factory restarted: open the URL it printed");
  }
}

/** F1.7: on a 401, forgets `token` (unless a newer one was stored meanwhile) and throws TokenRejected. */
function checkToken(res: Response, token: string): void {
  if (res.status !== 401) return;
  // Only if it is still the stored one: a new URL opened meanwhile stored a newer token.
  if (sessionStorage.getItem(TOKEN_KEY) === token) sessionStorage.removeItem(TOKEN_KEY);
  throw new TokenRejected();
}

/** A read of the state: the state and the ETag it came with, or `unchanged` when the server answered 304 (F6.2). */
export type StateRead = { state: State; etag: string | null } | "unchanged";

/**
 * GET /api/state with the token, and with the ETag the page last got as If-None-Match, so an unchanged
 * state costs a 304 with no body (F6.2). Throws TokenRejected on 401 and an Error on any other answer
 * but 200 or 304.
 */
export async function fetchState(token: string, etag: string | null = null): Promise<StateRead> {
  const headers: Record<string, string> = { "X-Shipit-Token": token };
  if (etag !== null) headers["If-None-Match"] = etag;
  const res = await fetch("/api/state", { headers });
  checkToken(res, token);
  if (res.status === 304 && etag !== null) return "unchanged";
  if (!res.ok) throw new Error(`GET /api/state: ${res.status}`);
  return { state: (await res.json()) as State, etag: res.headers.get("ETag") };
}

export interface ActionBody { repo: string; issue: number; action: "approve" | "requestChanges" | "answer" | "retry"; text?: string }

/**
 * POST /api/actions with the token (F3). Resolves to null when it worked (204), else to what to show:
 * the API's own error word for word (F3.8), or the issue's stage and wait when it has moved on (F3.7).
 * Throws TokenRejected on 401 (F1.7).
 */
export async function postAction(token: string, body: ActionBody): Promise<string | null> {
  const res = await fetch("/api/actions", {
    method: "POST",
    headers: { "X-Shipit-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 204) return null;
  checkToken(res, token);
  const reply = (await res.json().catch(() => ({}))) as { error?: string; stage?: string | null; wait?: string };
  if (res.status === 409) return `It has moved on: ${reply.stage ?? "no stage"}, ${reply.wait ?? "unknown"}${reply.error ? ` (${reply.error})` : ""}`;
  return reply.error ?? `POST /api/actions: ${res.status}`;
}

/** GET /api/settings with the token (F5.1); throws TokenRejected on 401 and an Error on any other answer but 200. */
export async function fetchSettings(token: string): Promise<Settings> {
  const res = await fetch("/api/settings", { headers: { "X-Shipit-Token": token } });
  checkToken(res, token);
  if (!res.ok) throw new Error(`GET /api/settings: ${res.status}`);
  return (await res.json()) as Settings;
}

export interface FieldError { path: string; message: string }

/** `images` (images spec): each image's file name and its bytes in base64, in the order added; left out when there are none. */
export interface RequestBody { repo: string; title: string; text: string; buildModel?: string; images?: { name: string; data: string }[] }

/**
 * The created issue. With images, `missingImages` names those whose upload failed (images F2.3), and `blocked` says why the
 * issue keeps the blocked label and to remove it to start the run (F1.5).
 */
export interface Created { number: number; url: string; missingImages?: string[]; blocked?: string }

/**
 * POST /api/requests with the token (terminal F1, F4.2). Resolves to the new issue, or
 * to the API's own error word for word (F4.4, F4.3). Throws TokenRejected on 401 (F1.7).
 */
export async function postRequest(token: string, body: RequestBody): Promise<Created | { error: string }> {
  const res = await fetch("/api/requests", {
    method: "POST",
    headers: { "X-Shipit-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  checkToken(res, token);
  const reply = (await res.json().catch(() => ({}))) as Partial<Created> & { error?: string };
  if (res.status === 201 && reply.number !== undefined && reply.url !== undefined) {
    const { number, url, missingImages, blocked } = reply;
    return { number, url, ...(missingImages?.length ? { missingImages } : {}), ...(blocked ? { blocked } : {}) };
  }
  return { error: reply.error ?? `POST /api/requests: ${res.status}` };
}

/** PUT /api/settings with the token (F5.2). Resolves to [] once saved, else each error by field path (F5.3). Throws TokenRejected on 401. */
export async function putSettings(token: string, settings: Settings): Promise<FieldError[]> {
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "X-Shipit-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (res.status === 204) return [];
  checkToken(res, token);
  const reply = (await res.json().catch(() => ({}))) as { errors?: FieldError[]; error?: string };
  return reply.errors ?? [{ path: "(settings)", message: reply.error ?? `PUT /api/settings: ${res.status}` }];
}

/** What GET /api/terminal answers: the Terminal tab's lists, or why there is no terminal (F2.1a, F2.7). */
export interface TerminalInfo { available: boolean; reason?: string; folders: string[]; folderRepos: Record<string, string>; command: string; models: string[] }

/** GET /api/terminal with the token; throws TokenRejected on 401 and an Error on any other answer but 200. */
export async function fetchTerminal(token: string): Promise<TerminalInfo> {
  const res = await fetch("/api/terminal", { headers: { "X-Shipit-Token": token } });
  checkToken(res, token);
  if (!res.ok) throw new Error(`GET /api/terminal: ${res.status}`);
  return (await res.json()) as TerminalInfo;
}

/**
 * POST /api/terminal with the token (F2.2): `model` is an alias or full ID, none for the default; the new session's id, or the API's own reason word for word
 * (a 429 when three are open, F2.6a). Throws TokenRejected on 401.
 */
export async function postTerminal(token: string, folder: string, model: string | null = null): Promise<{ id: string } | { error: string }> {
  const res = await fetch("/api/terminal", {
    method: "POST",
    headers: { "X-Shipit-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify(model === null ? { folder } : { folder, model }),
  });
  checkToken(res, token);
  const reply = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (res.ok && typeof reply.id === "string") return { id: reply.id };
  return { error: reply.error ?? `POST /api/terminal: ${res.status}` };
}

/** GET /api/repos with the token (repos F1.1): the watched repos and their state; throws TokenRejected on 401 and an Error on any other answer but 200. */
export async function fetchRepos(token: string): Promise<WatchedRepo[]> {
  const res = await fetch("/api/repos", { headers: { "X-Shipit-Token": token } });
  checkToken(res, token);
  if (!res.ok) throw new Error(`GET /api/repos: ${res.status}`);
  const list: unknown = await res.json();
  if (!Array.isArray(list)) throw new Error("GET /api/repos: not a list");
  return list as WatchedRepo[];
}

/**
 * GET /api/github/repos with the token (repos F1.2, F1.4): your other repos, or gh's own message word for word when it failed (a 502).
 * Throws TokenRejected on 401.
 */
export async function fetchGithubRepos(token: string): Promise<{ repos: ListedRepo[]; truncated: boolean } | { error: string }> {
  const res = await fetch("/api/github/repos", { headers: { "X-Shipit-Token": token } });
  checkToken(res, token);
  const reply = (await res.json().catch(() => ({}))) as { repos?: ListedRepo[]; truncated?: boolean; error?: string };
  if (res.ok && Array.isArray(reply.repos)) return { repos: reply.repos, truncated: reply.truncated === true };
  return { error: reply.error ?? `GET /api/github/repos: ${res.status}` };
}

/**
 * POST /api/repos with the token (repos F2.4, F2.5): the repo as it is now watched, or the API's own reason word for word.
 * Throws TokenRejected on 401.
 */
export async function postRepo(token: string, body: { github: string; path: string }): Promise<{ repo: WatchedRepo } | { error: string }> {
  const res = await fetch("/api/repos", {
    method: "POST",
    headers: { "X-Shipit-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  checkToken(res, token);
  const reply = (await res.json().catch(() => ({}))) as Partial<WatchedRepo> & { error?: string };
  if (res.status === 201 && typeof reply.github === "string" && typeof reply.path === "string") return { repo: { github: reply.github, path: reply.path, state: reply.state ?? null, live: reply.live ?? false } };
  return { error: reply.error ?? `POST /api/repos: ${res.status}` };
}

/**
 * GET /api/clones with the token (repos F2.2): the folders on this machine that are clones of `repo`, at most 3. Any
 * answer but 200 is no folders (the owner types it instead); throws TokenRejected on 401.
 */
export async function fetchClones(token: string, repo: string): Promise<string[]> {
  const res = await fetch(`/api/clones?github=${encodeURIComponent(repo)}`, { headers: { "X-Shipit-Token": token } });
  checkToken(res, token);
  if (!res.ok) return [];
  const reply = (await res.json().catch(() => ({}))) as { folders?: unknown };
  return Array.isArray(reply.folders) ? reply.folders.filter((x): x is string => typeof x === "string") : [];
}

/**
 * POST /api/repos/labels with the token (repos F2.6): the label names created and the repo's new state, or the API's own reason word
 * for word, with any labels made before it failed and the repo's state after. Throws TokenRejected on 401.
 */
export async function postCreateLabels(token: string, github: string): Promise<{ created: string[]; state: string } | { error: string; created: string[]; state: string | null }> {
  const res = await fetch("/api/repos/labels", {
    method: "POST",
    headers: { "X-Shipit-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify({ github }),
  });
  checkToken(res, token);
  const reply = (await res.json().catch(() => ({}))) as { created?: string[]; state?: string; error?: string };
  if (res.ok && Array.isArray(reply.created) && typeof reply.state === "string") return { created: reply.created, state: reply.state };
  return { error: reply.error ?? `POST /api/repos/labels: ${res.status}`, created: reply.created ?? [], state: reply.state ?? null };
}

/**
 * DELETE /api/repos/<owner>/<name> with the token (repos F3.1, F3.2): null once it is no longer watched, or the API's own reason word for word
 * (a 409 when work is in flight). Throws TokenRejected on 401.
 */
export async function deleteRepo(token: string, repo: string): Promise<string | null> {
  const res = await fetch(`/api/repos/${repo.split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE", headers: { "X-Shipit-Token": token } });
  checkToken(res, token);
  if (res.ok) return null;
  const reply = (await res.json().catch(() => ({}))) as { error?: string };
  return reply.error ?? `DELETE /api/repos: ${res.status}`;
}
