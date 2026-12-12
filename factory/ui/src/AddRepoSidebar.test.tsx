// Add a repository from the sidebar, slice 3 (docs/specs/2026-12-12-factory-requests-sidebar.md F1.1, F1.2, F2.4, F2.6 second part).
// The real App with fetch stubbed.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { State } from "../../src/graph.ts";
import type { WatchedRepo } from "../../src/repos.ts";
import App from "./App.tsx";
import { TOKEN_KEY } from "./lib/api.ts";

const W = "acme/widget";
const NEW = "acme/newer";
// The repo that gets added already has a request in the state (its issue exists on GitHub), so its group has a row of its own.
const NEWROW: State["rows"][number] = {
  id: `${NEW}#10`, repo: NEW, issue: 10, title: "Make it so", closed: false, closedAt: null, fingerprint: "n10",
  nodes: [
    { id: `${NEW}#10/issue`, kind: "issue", label: "Issue #10", state: "waiting", url: `https://github.com/${NEW}/issues/10`, issue: 10, createdAt: "2026-12-05T00:00:00Z", wait: "waits for a slot" },
    { id: `${NEW}#10/issue/pr`, kind: "pr", label: "PR", state: "next", url: null, issue: null, createdAt: null },
  ],
  edges: [],
};
const STATE: State = { etag: "e", lastPollAt: "2026-12-10T12:00:00Z", repos: [W], rows: [NEWROW] };
const WIDGET: WatchedRepo = { github: W, path: "/src/widget", state: "missing labels: q:spec", live: true };
const LATER: WatchedRepo = { github: "acme/later", path: "/src/later", state: null, live: false };

/** GET /api/repos always answers `served`, so a group that shows after an add came from the add's own reply, not a re-read. */
let served: WatchedRepo[];
let fetchMock: ReturnType<typeof vi.fn<(path: string, init?: RequestInit) => Promise<Response>>>;
function stub(opts: { repos?: WatchedRepo[]; del?: { status: number; body: unknown } } = {}) {
  served = opts.repos ?? [WIDGET];
  fetchMock = vi.fn((path: string, init?: RequestInit): Promise<Response> => {
    const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (path === "/api/state") return json(STATE);
    if (path === "/api/repos" && init?.method === "POST") return json({ ...JSON.parse(init.body as string), state: null, live: false }, 201);
    if (path === "/api/repos") return json(served);
    if (path === "/api/github/repos") return json({ repos: [{ github: NEW, pushedAt: "2026-12-09T00:00:00Z" }], truncated: false });
    if (path.startsWith("/api/clones")) return json({ folders: [] });
    if (path === "/api/repos/labels") return json({ github: W, created: ["q:spec"], state: "watching" });
    if (path.startsWith("/api/repos/") && init?.method === "DELETE") return json(opts.del?.body ?? { github: W }, opts.del?.status ?? 200);
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
}
async function load(opts?: Parameters<typeof stub>[0]) {
  stub(opts);
  render(<App />);
  await screen.findByRole("group", { name: "Factory" });
  await act(async () => {});
}
beforeEach(() => { sessionStorage.clear(); sessionStorage.setItem(TOKEN_KEY, "t"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

const side = () => document.querySelector('[data-slot="sidebar"]') as HTMLElement;
const group = (name: string) => screen.getByRole("group", { name });
const openMenu = async (repo: string) => { await act(async () => { fireEvent.click(within(group(repo)).getByRole("button", { name: `${repo} menu` })); }); };

describe("F1.1: Add repository is the sidebar's top item and opens the add flow in a dialog", () => {
  it("is the first button of the sidebar, and opens the Add repository dialog with your repositories", async () => {
    await load();
    const first = within(side()).getAllByRole("button")[0]!;
    expect(first.textContent).toContain("Add repository");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => { fireEvent.click(first); });
    const dialog = screen.getByRole("dialog", { name: "Add repository" });
    expect(await within(dialog).findByText(NEW)).toBeTruthy();
  });

  it("has no Repos item or page: the Factory group holds only Settings", async () => {
    await load();
    expect(within(group("Factory")).getAllByRole("button").map((b) => b.textContent!.trim())).toEqual(["Settings"]);
    expect(screen.queryByRole("button", { name: "Repos" })).toBeNull();
  });

  it("F2.6: a kept Repos page from before is not used: the page opens on Home", async () => {
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "repos", repo: null }));
    await load();
    expect(screen.getByRole("heading", { name: "Home" })).toBeTruthy();
  });
});

describe("F1.2: an added repo's group appears at once and the dialog closes", () => {
  it("Confirm closes the dialog and shows the group, waiting for the next poll with its rows and + New request disabled, before any re-read", async () => {
    await load();
    await act(async () => { fireEvent.click(within(side()).getByRole("button", { name: /Add repository/ })); });
    const dialog = screen.getByRole("dialog", { name: "Add repository" });
    fireEvent.click(within(await within(dialog).findByText(NEW).then((e) => e.closest("li")!)).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Local folder"), { target: { value: "/src/newer" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm" })); });
    expect(screen.queryByRole("dialog")).toBeNull();
    const added = group(NEW);
    expect(within(added).getByText("waiting for the next poll")).toBeTruthy();
    // F1.2: with its requests; F2.4: its rows and + New request (and its other items) are disabled, while a live repo's are not.
    expect(within(added).getByRole("button", { name: "Make it so" })).toBeTruthy();
    for (const name of ["+ New request", "Make it so", "Graph", "Inbox", "New request", "Terminal"]) expect((within(added).getByRole("button", { name }) as HTMLButtonElement).disabled, name).toBe(true);
    for (const name of ["+ New request", "Graph", "Inbox"]) expect((within(group(W)).getByRole("button", { name }) as HTMLButtonElement).disabled, `${W} ${name}`).toBe(false);
  });
});

describe("F2.4: a group's header menu", () => {
  it("shows the repo's state beside its name, and a repo that isn't live says waiting for the next poll", async () => {
    await load({ repos: [WIDGET, LATER] });
    expect(within(group(W)).getByText("missing labels: q:spec")).toBeTruthy();
    expect(within(group(W)).queryByText("waiting for the next poll")).toBeNull();
    expect(within(group("acme/later")).getByText("waiting for the next poll")).toBeTruthy();
  });

  it("Create labels re-checks the repo and shows its new state in the group", async () => {
    await load();
    await openMenu(W);
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Create labels" })); });
    expect(within(group(W)).getByText("watching")).toBeTruthy();
    expect(within(group(W)).getByRole("status").textContent).toBe("created q:spec");
  });

  it("Stop watching removes the group at once, and an open page of that repo falls back to Home", async () => {
    await load({ repos: [WIDGET, LATER] });
    fireEvent.click(within(group(W)).getByRole("button", { name: "+ New request" }));
    expect(screen.getByRole("region", { name: `${W} · New request` })).toBeTruthy();
    await openMenu(W);
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Stop watching" })); });
    expect(screen.queryByRole("group", { name: W })).toBeNull();
    expect(screen.getByRole("group", { name: "acme/later" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Home" })).toBeTruthy();
  });

  it("a refused Stop watching keeps the group and says why in it", async () => {
    await load({ del: { status: 409, body: { error: "acme/widget has running or in-review issues; stop watching it when they're done" } } });
    await openMenu(W);
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Stop watching" })); });
    expect(within(group(W)).getByRole("alert").textContent).toContain("has running or in-review issues");
  });
});

describe("F2.4, F1.2: a read that began before a change does not undo it", () => {
  it("a repo-list read still in flight when the owner stops watching a repo does not bring its group back", async () => {
    await load({ repos: [WIDGET, LATER] });
    const original = fetchMock.getMockImplementation()!;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const stale = JSON.stringify([WIDGET, LATER]);
    fetchMock.mockImplementation((path: string, init?: RequestInit) => (path === "/api/repos" && init?.method === undefined ? gate.then(() => new Response(stale, { status: 200 })) : original(path, init)));
    // The page reads again (the tab is shown again), and that read hangs.
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await openMenu(W);
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Stop watching" })); });
    expect(screen.queryByRole("group", { name: W })).toBeNull();
    await act(async () => { release(); });
    expect(screen.queryByRole("group", { name: W })).toBeNull();
    visibility.mockRestore();
  });
});
