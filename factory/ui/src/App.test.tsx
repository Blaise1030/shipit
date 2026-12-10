import { act, cleanup, render, screen } from "@testing-library/react";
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
