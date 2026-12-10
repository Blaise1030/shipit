// The page's side of the start token (F1.6) and its one read (GET /api/state).
import type { State } from "../../../src/graph.ts";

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

/** GET /api/state with the token; throws TokenRejected on 401 and an Error on any other answer but 200. */
export async function fetchState(token: string): Promise<State> {
  const res = await fetch("/api/state", { headers: { "X-Shipit-Token": token } });
  checkToken(res, token);
  if (!res.ok) throw new Error(`GET /api/state: ${res.status}`);
  return (await res.json()) as State;
}

export interface ActionBody { repo: string; issue: number; action: "approve" | "requestChanges"; text?: string }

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
