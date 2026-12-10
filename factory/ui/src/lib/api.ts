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

/** GET /api/state with the token; throws on any answer but 200. */
export async function fetchState(token: string): Promise<State> {
  const res = await fetch("/api/state", { headers: { "X-Shipit-Token": token } });
  if (!res.ok) throw new Error(`GET /api/state: ${res.status}`);
  return (await res.json()) as State;
}
