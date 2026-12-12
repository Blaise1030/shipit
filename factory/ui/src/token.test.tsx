import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.tsx";
import { fetchState, takeToken, TOKEN_KEY } from "./lib/api.ts";

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("F1.6: the start token", () => {
  it("moves the token from the URL fragment to sessionStorage, removes it from the address bar, and sends it on every API call", async () => {
    window.history.replaceState(null, "", `/#token=${"ab".repeat(32)}`);
    const depth = window.history.length;
    expect(takeToken()).toBe("ab".repeat(32));
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("ab".repeat(32));
    expect(window.location.href).toBe(`${window.location.origin}/`);
    // Replaced, not pushed: Back doesn't bring the token back.
    expect(window.history.length).toBe(depth);
    // A reload keeps it: the fragment is gone, sessionStorage still has it.
    expect(takeToken()).toBe("ab".repeat(32));

    const fetch = vi.fn(async () => new Response(JSON.stringify({ etag: "e", lastPollAt: null, repos: [], rows: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await fetchState("ab".repeat(32));
    expect(fetch).toHaveBeenCalledWith("/api/state", expect.objectContaining({ headers: { "X-Shipit-Token": "ab".repeat(32) } }));
  });

  it("the page opened from the printed URL takes the token out of the address bar and sends it", async () => {
    window.history.replaceState(null, "", `/#token=${"cd".repeat(32)}`);
    const fetch = vi.fn(async (path: string) => new Response(path === "/api/repos" ? JSON.stringify([{ github: "acme/widget", path: "/src/widget", state: "watching", live: true }]) : JSON.stringify({ etag: "e", lastPollAt: null, repos: ["acme/widget"], rows: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    render(<App />);
    expect(window.location.hash).toBe("");
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("cd".repeat(32));
    await screen.findByRole("group", { name: "acme/widget" });
    expect(fetch).toHaveBeenCalledWith("/api/state", expect.objectContaining({ headers: { "X-Shipit-Token": "cd".repeat(32) } }));
  });

  it("shows how to open the page when it was opened without a token, and calls no API", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(takeToken()).toBeNull();
    render(<App />);
    expect(screen.getByText("Open the URL that shipit-factory start printed")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
