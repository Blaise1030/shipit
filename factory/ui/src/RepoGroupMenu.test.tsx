// A group's header menu (requests-sidebar F2.4): Stop watching and Create labels, moved from the Repos page.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WatchedRepo } from "../../src/repos.ts";
import { RepoGroupMenu } from "./RepoGroupMenu.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const repo = (state: string | null): WatchedRepo => ({ github: "acme/first", path: "/src/first", state, live: true });

function stub(api: { labels?: { status: number; body: unknown }; del?: { status: number; body: unknown } } = {}) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/repos/labels" && init?.method === "POST") {
      const reply = api.labels ?? { status: 200, body: { created: [], state: "watching" } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    if (path.startsWith("/api/repos/") && init?.method === "DELETE") {
      const reply = api.del ?? { status: 200, body: { github: "acme/first" } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function menu(state: string | null, api: Parameters<typeof stub>[0] = {}, over: { onState?: (g: string, s: string) => void; onStopped?: (g: string) => void; onRejected?: () => void } = {}) {
  const fetch = stub(api);
  render(<RepoGroupMenu repo={repo(state)} token="t" onState={over.onState ?? (() => {})} onStopped={over.onStopped ?? (() => {})} onRejected={over.onRejected ?? (() => {})} />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "acme/first menu" })); });
  return fetch;
}
const item = (name: string) => screen.getByRole("menuitem", { name });
const MISSING = "missing labels: q:review, q:question";

describe("F2.4: the group's header menu", () => {
  it("has Stop watching and Create labels", async () => {
    await menu(MISSING);
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Create labels", "Stop watching"]);
  });

  it("Create labels is enabled only when the repo's state is missing labels", async () => {
    await menu(MISSING);
    expect(item("Create labels").getAttribute("aria-disabled")).not.toBe("true");
    cleanup();
    await menu("watching");
    expect(item("Create labels").getAttribute("aria-disabled")).toBe("true");
  });

  it("Create labels sends only that repo, shows each name created, and hands over the new state", async () => {
    const onState = vi.fn();
    const fetch = await menu(MISSING, { labels: { status: 200, body: { github: "acme/first", created: ["q:review", "q:question"], state: "watching" } } }, { onState });
    await act(async () => { fireEvent.click(item("Create labels")); });
    const post = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([p]) => p === "/api/repos/labels")!;
    expect(post[1].headers).toMatchObject({ "X-Shipit-Token": "t" });
    expect(JSON.parse(post[1].body as string)).toEqual({ github: "acme/first" });
    expect(screen.getByRole("status").textContent).toBe("created q:review, q:question");
    expect(onState).toHaveBeenCalledWith("acme/first", "watching");
  });

  it("when creating fails partway, shows the labels already created with the reason, and the re-checked state", async () => {
    const onState = vi.fn();
    await menu(MISSING, { labels: { status: 502, body: { error: "HTTP 502: bad gateway", created: ["q:review"], state: "missing labels: q:question" } } }, { onState });
    await act(async () => { fireEvent.click(item("Create labels")); });
    expect(screen.getByRole("alert").textContent).toBe("created q:review; HTTP 502: bad gateway");
    expect(onState).toHaveBeenCalledWith("acme/first", "missing labels: q:question");
  });

  it("says nothing needed creating when the server created none", async () => {
    await menu(MISSING, { labels: { status: 200, body: { github: "acme/first", created: [], state: "watching" } } });
    await act(async () => { fireEvent.click(item("Create labels")); });
    expect(screen.getByRole("status").textContent).toBe("no labels needed creating");
  });

  it("Stop watching sends DELETE with the token and hands the repo over as stopped, with no dialog", async () => {
    const onStopped = vi.fn();
    const fetch = await menu("watching", {}, { onStopped });
    await act(async () => { fireEvent.click(item("Stop watching")); });
    const del = (fetch.mock.calls as unknown as [string, RequestInit][]).find(([, init]) => init?.method === "DELETE")!;
    expect(del[0]).toBe("/api/repos/acme/first");
    expect(del[1].headers).toMatchObject({ "X-Shipit-Token": "t" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onStopped).toHaveBeenCalledWith("acme/first");
  });

  it("a 409 shows the server's reason in the group and keeps the repo", async () => {
    const onStopped = vi.fn();
    await menu("watching", { del: { status: 409, body: { error: "acme/first has running or in-review issues; stop watching it when they're done" } } }, { onStopped });
    await act(async () => { fireEvent.click(item("Stop watching")); });
    expect(within(document.body).getByRole("alert").textContent).toContain("acme/first has running or in-review issues");
    expect(onStopped).not.toHaveBeenCalled();
  });

  it("a 401 calls onRejected", async () => {
    const onRejected = vi.fn();
    await menu("watching", { del: { status: 401, body: {} } }, { onRejected });
    await act(async () => { fireEvent.click(item("Stop watching")); });
    expect(onRejected).toHaveBeenCalled();
  });
});
