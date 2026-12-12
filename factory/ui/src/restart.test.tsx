import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { openRequest } from "./openRequest.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { State } from "../../src/graph.ts";
import App from "./App.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

/** One request in the one watched repo, so the sidebar's group shows the state has been read. */
const empty: State = {
  etag: "e", lastPollAt: null, repos: ["acme/widget"],
  rows: [{ id: "acme/widget#1", repo: "acme/widget", issue: 1, title: "Loaded request", closed: false, closedAt: null, fingerprint: "1", edges: [],
    nodes: [{ id: "n", kind: "request", label: "Request", state: "running", url: "https://github.com/acme/widget/issues/1", issue: 1, createdAt: null }] }],
};
const loaded = () => screen.queryByRole("button", { name: "Loaded request" });

/** Hides or shows the page, as the browser does when the owner switches tabs. */
function setVisible(visible: boolean): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (visible ? "visible" : "hidden") });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => !visible });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** The page also reads GET /api/repos for the sidebar: answered here, so `fetch` below sees only the state's and actions' calls. */
const withRepos = (fetch: (path: string, init: RequestInit) => Promise<Response>) => (path: string, init: RequestInit) =>
  path === "/api/repos" ? Promise.resolve(new Response(JSON.stringify([{ github: "acme/widget", path: "/src/widget", state: "watching", live: true }]), { status: 200 })) : fetch(path, init);

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/");
  sessionStorage.setItem(TOKEN_KEY, "old");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("F1.7: the factory restarted", () => {
  it("on a 401, clears the token, says to open the printed URL, and stops calling the API", async () => {
    const replies = [new Response(JSON.stringify(empty), { status: 200 }), new Response("Unauthorized\n", { status: 401 })];
    const fetch = vi.fn(async () => replies.shift() ?? new Response(JSON.stringify(empty), { status: 200 }));
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(loaded()).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).toBe("The factory restarted: open the URL it printed");
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // The old sidebar is gone, not left looking current.
    expect(loaded()).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("after a 401, hiding and showing the tab calls the API no more (F6.7's listener stops too)", async () => {
    const replies = [new Response(JSON.stringify(empty), { status: 200 }), new Response("Unauthorized\n", { status: 401 })];
    const fetch = vi.fn(async () => replies.shift() ?? new Response(JSON.stringify(empty), { status: 200 }));
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).toBe("The factory restarted: open the URL it printed");

    await act(async () => { setVisible(false); });
    await act(async () => { setVisible(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("the new token's first read sends no If-None-Match from the old one, and shows the state", async () => {
    const replies = [
      new Response(JSON.stringify(empty), { status: 200, headers: { ETag: '"e1"' } }),
      new Response("Unauthorized\n", { status: 401 }),
    ];
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
      replies.shift() ?? new Response(JSON.stringify(empty), { status: 200, headers: { ETag: '"e1"' } }));
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(screen.getByRole("alert").textContent).toBe("The factory restarted: open the URL it printed");

    await act(async () => {
      window.location.hash = "#token=beef";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetch.mock.calls[2]).toEqual(["/api/state", expect.objectContaining({ headers: { "X-Shipit-Token": "beef" } })]);
    // A restart starts again at Home (requests-sidebar F5.2): the sidebar shows the state.
    expect(loaded()).toBeTruthy();
  });

  it("opening the new URL in the same tab (only the fragment changes, no reload) takes its token and shows the state", async () => {
    const replies = [new Response("Unauthorized\n", { status: 401 })];
    const fetch = vi.fn(async () => replies.shift() ?? new Response(JSON.stringify(empty), { status: 200 }));
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent).toBe("The factory restarted: open the URL it printed");

    await act(async () => {
      window.location.hash = "#token=beef";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    // A restart starts again at Home (requests-sidebar F5.2): the sidebar shows the state.
    expect(loaded()).toBeTruthy();
    expect(fetch).toHaveBeenLastCalledWith("/api/state", expect.objectContaining({ headers: { "X-Shipit-Token": "beef" } }));
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("beef");
    expect(window.location.hash).toBe("");
  });

  it("a 401 for the old token that lands after the new URL was opened keeps the new token", async () => {
    let answerOld: (r: Response) => void = () => {};
    const fetch = vi.fn((_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>)["X-Shipit-Token"] === "old"
        ? new Promise<Response>((resolve) => { answerOld = resolve; })
        : Promise.resolve(new Response(JSON.stringify(empty), { status: 200 })));
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => {
      window.location.hash = "#token=beef";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      answerOld(new Response("Unauthorized\n", { status: 401 }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("beef");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loaded()).toBeTruthy();
  });

  it("a failed connection (factory stopped, not yet back) keeps the token and keeps refreshing", async () => {
    let calls = 0;
    const fetch = vi.fn(async () => {
      if (calls++ === 0) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(empty), { status: 200 });
    });
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("old");

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(loaded()).toBeTruthy();
  });

  it("another failure keeps the token and keeps refreshing", async () => {
    const replies = [new Response("Internal error\n", { status: 500 })];
    const fetch = vi.fn(async () => replies.shift() ?? new Response(JSON.stringify(empty), { status: 200 }));
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("old");

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(loaded()).toBeTruthy();
  });

  it("a request page's action that gets 401 clears the token, shows the restart message, and stops calling the API", async () => {
    const awaiting: State = {
      etag: "e", lastPollAt: "2026-12-10T12:00:00Z", repos: ["acme/widget"],
      rows: [{
        id: "acme/widget#7", repo: "acme/widget", issue: 7, title: "Dark mode", closed: false, closedAt: null, fingerprint: "f", edges: [],
        nodes: [{ id: "s", kind: "spec", label: "Spec", state: "yourTurn", url: "https://github.com/acme/widget/issues/7", issue: 7, createdAt: "2026-12-01T00:00:00Z", doc: "spec" }],
      }],
    };
    const fetch = vi.fn(async (path: string, init?: RequestInit) =>
      path === "/api/actions" && init?.method === "POST" ? new Response("Unauthorized\n", { status: 401 }) : new Response(JSON.stringify(awaiting), { status: 200 }));
    vi.stubGlobal("fetch", withRepos(fetch));

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const inbox = openRequest({ repo: "acme/widget", title: "Dark mode" });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { fireEvent.click(within(inbox).getByRole("button", { name: "Approve" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(screen.getByRole("alert").textContent).toBe("The factory restarted: open the URL it printed");
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    const calls = fetch.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(fetch.mock.calls.length).toBe(calls);
  });
});
