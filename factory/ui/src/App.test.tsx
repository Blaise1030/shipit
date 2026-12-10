import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.setItem(TOKEN_KEY, "t");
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
    const fetch = vi.fn(async () => new Response(JSON.stringify(replies.shift() ?? state("Second title")), { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("#8 First title")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(4_900); });
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText("#8 Second title")).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(fetch).toHaveBeenCalledTimes(3);
    // Every refresh sends the token.
    for (const call of fetch.mock.calls as unknown as [string, RequestInit][]) {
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
      if (path === "/api/actions" && init?.method === "POST") return new Response(null, { status: 204 });
      const acted = fetch.mock.calls.some(([p]) => p === "/api/actions");
      return new Response(JSON.stringify(awaiting(acted ? "pending" : "yourTurn")), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    // Radix tabs switch on mousedown.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Inbox" }), { button: 0 });
    const inbox = screen.getByRole("tabpanel", { name: "Inbox" });
    await act(async () => { fireEvent.click(within(inbox).getByRole("button", { name: "Approve" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(fetch.mock.calls.map(([p]) => p)).toEqual(["/api/state", "/api/actions", "/api/state"]);
    expect(within(inbox).getByText("Approved")).toBeTruthy();
    expect(within(inbox).queryAllByRole("button")).toEqual([]);
  });
});
