import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

const empty = { etag: "e", lastPollAt: null, repos: [], rows: [] };

beforeEach(() => {
  vi.useFakeTimers();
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
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("No requests yet.")).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).toBe("The factory restarted: open the URL it printed");
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // The old graph is gone, not left looking current.
    expect(screen.queryByText("No requests yet.")).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("another failure keeps the token and keeps refreshing", async () => {
    const replies = [new Response("Internal error\n", { status: 500 })];
    const fetch = vi.fn(async () => replies.shift() ?? new Response(JSON.stringify(empty), { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("old");

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText("No requests yet.")).toBeTruthy();
  });
});
