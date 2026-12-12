import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { openFlow } from "./openFlow.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { State } from "../../src/graph.ts";
import App from "./App.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

const state = (title: string): State => ({
  etag: title, lastPollAt: "2026-12-10T12:00:00Z", repos: ["acme/widget"],
  rows: [{
    id: "acme/widget#8", repo: "acme/widget", issue: 8, title, closed: false, closedAt: null, fingerprint: title, edges: [],
    nodes: [{ id: "n", kind: "request", label: "Request", state: "running", url: "https://github.com/acme/widget/issues/8", issue: 8, createdAt: null }],
  }],
});

/** The page also reads GET /api/repos for the sidebar; these tests count and read the state's calls. */
const stateCalls = (fetch: { mock: { calls: unknown[][] } }) => fetch.mock.calls.filter(([path]) => path === "/api/state");
const reposReply = () => new Response("[]", { status: 200 });

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.setItem(TOKEN_KEY, "t");
  sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "graph", repo: null })); // Home is the default now; these tests read the Graph.
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("F6.3: the page refreshes", () => {
  it("calls GET /api/state again every 5 seconds and shows the new state", async () => {
    const replies = [state("First title"), state("Second title")];
    const fetch = vi.fn(async (path: string) => path === "/api/repos" ? reposReply() : new Response(JSON.stringify(replies.shift() ?? state("Second title")), { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("#8 First title")).toBeTruthy();
    expect(stateCalls(fetch)).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(4_900); });
    expect(stateCalls(fetch)).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(stateCalls(fetch)).toHaveLength(2);
    expect(screen.getByText("#8 Second title")).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(stateCalls(fetch)).toHaveLength(3);
    // Every refresh sends the token.
    for (const call of stateCalls(fetch) as unknown as [string, RequestInit][]) {
      expect(call).toEqual(["/api/state", expect.objectContaining({ headers: { "X-Shipit-Token": "t" } })]);
    }
  });
});

describe("F3.10: after an action", () => {
  it("the Inbox tab's action is followed at once by a fresh GET /api/state, which shows the node pending", async () => {
    const awaiting = (state: "yourTurn" | "pending"): State => ({
      etag: state, lastPollAt: "2026-12-10T12:00:00Z", repos: ["acme/widget"],
      rows: [{
        id: "acme/widget#7", repo: "acme/widget", issue: 7, title: "Dark mode", closed: false, closedAt: null, fingerprint: state, edges: [],
        nodes: [{ id: "s", kind: "spec", label: "Spec", state, url: "https://github.com/acme/widget/issues/7", issue: 7, createdAt: "2026-12-01T00:00:00Z",
          ...(state === "yourTurn" ? { doc: "spec" as const } : { pending: "approve" }) }],
      }],
    });
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/repos") return reposReply();
      if (path === "/api/actions" && init?.method === "POST") return new Response(null, { status: 204 });
      const acted = fetch.mock.calls.some(([p]) => p === "/api/actions");
      return new Response(JSON.stringify(awaiting(acted ? "pending" : "yourTurn")), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const inbox = openFlow({ flow: "Inbox" });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { fireEvent.click(within(inbox).getByRole("button", { name: "Approve" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(fetch.mock.calls.map(([p]) => p).filter((p) => p !== "/api/repos")).toEqual(["/api/state", "/api/actions", "/api/state"]);
    expect(within(inbox).getByText("Approved")).toBeTruthy();
    expect(within(inbox).queryAllByRole("button")).toEqual([]);
  });
});

describe("F6.2: the page's refresh sends the ETag it last got", () => {
  it("sends If-None-Match with the last ETag; on 304 it keeps showing the state it has", async () => {
    const replies = [
      () => new Response(JSON.stringify(state("First title")), { status: 200, headers: { ETag: '"e1"' } }),
      () => new Response(JSON.stringify(state("Second title")), { status: 200, headers: { ETag: '"e2"' } }),
    ];
    const fetch = vi.fn(async (path: string, _init?: RequestInit) => path === "/api/repos" ? reposReply() :
      (replies.shift() ?? (() => new Response(null, { status: 304, headers: { ETag: '"e2"' } })))());
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(stateCalls(fetch)).toHaveLength(3);
    const reads = stateCalls(fetch);
    expect(reads[0]![1]).toEqual(expect.objectContaining({ headers: { "X-Shipit-Token": "t" } }));
    expect(reads[1]![1]).toEqual(expect.objectContaining({ headers: { "X-Shipit-Token": "t", "If-None-Match": '"e1"' } }));
    // The newest ETag, not the first one.
    expect(reads[2]![1]).toEqual(expect.objectContaining({ headers: { "X-Shipit-Token": "t", "If-None-Match": '"e2"' } }));
    expect(screen.getByText("#8 Second title")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

/** Hides or shows the page, as the browser does when the owner switches tabs. */
function setVisible(visible: boolean): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (visible ? "visible" : "hidden") });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => !visible });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("F6.7: no refresh while the tab is hidden", () => {
  afterEach(() => setVisible(true));

  it("makes no GET /api/state calls while hidden, one as soon as it's shown, then every 5 seconds again", async () => {
    const fetch = vi.fn(async (path: string) => path === "/api/repos" ? reposReply() : new Response(JSON.stringify(state("First title")), { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(stateCalls(fetch)).toHaveLength(1);

    await act(async () => { setVisible(false); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(stateCalls(fetch)).toHaveLength(1);

    await act(async () => { setVisible(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(stateCalls(fetch)).toHaveLength(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(4_900); });
    expect(stateCalls(fetch)).toHaveLength(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(stateCalls(fetch)).toHaveLength(3);
  });

  it("opened in a hidden tab, it reads nothing until shown", async () => {
    setVisible(false);
    const fetch = vi.fn(async (path: string) => path === "/api/repos" ? reposReply() : new Response(JSON.stringify(state("First title")), { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(stateCalls(fetch)).toHaveLength(0);
    await act(async () => { setVisible(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(stateCalls(fetch)).toHaveLength(1);
    expect(screen.getByText("#8 First title")).toBeTruthy();
  });
});

describe("F3.3: the Settings tab reads again each time it opens", () => {
  it("opening Settings, leaving and opening it again sends GET /api/settings twice, and shows the repos of the second read", async () => {
    const settings = (repos: string[]) => ({ concurrency: 2, pollIntervalSeconds: 600, runTimeoutMinutes: 45, models: {}, repos: repos.map((github) => ({ github, path: `/src/${github}` })) });
    const replies = [settings(["acme/widget"]), settings(["acme/widget", "acme/added"])];
    const fetch = vi.fn(async (path: string) => {
      if (path === "/api/settings") return new Response(JSON.stringify(replies.shift()), { status: 200 });
      if (path === "/api/repos") return new Response(JSON.stringify([{ github: "acme/widget", path: "/src/widget", state: "watching", live: true }]), { status: 200 });
      if (path === "/api/github/repos") return new Response(JSON.stringify({ repos: [], truncated: false }), { status: 200 });
      return new Response(JSON.stringify(state("x")), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    render(<App />);
    await act(async () => {});
    openFlow({ flow: "Settings" });
    await act(async () => {});
    expect(screen.queryByDisplayValue("acme/added")).toBeNull();
    // Leave Settings for a page of the repo's group (Settings has a group of that name too, so look in the sidebar).
    fireEvent.click(within(within(document.querySelector('[data-slot="sidebar"]') as HTMLElement).getByRole("group", { name: "acme/widget" })).getByRole("button", { name: "Graph" }));
    await act(async () => {});
    openFlow({ flow: "Settings" });
    await act(async () => {});
    const reads = (fetch.mock.calls as unknown as [string][]).filter(([p]) => p === "/api/settings");
    expect(reads).toHaveLength(2);
    expect(screen.getByDisplayValue("acme/added")).toBeTruthy();
  });
});
