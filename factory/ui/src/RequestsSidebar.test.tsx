// The sidebar of requests per repo, slice 1 (docs/specs/2026-12-12-factory-requests-sidebar.md F2.1, F2.2, F2.5, F3.1, F5.2).
// The real App with fetch stubbed.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import type { WatchedRepo } from "../../src/repos.ts";
import App from "./App.tsx";
import { TOKEN_KEY } from "./lib/api.ts";
import { openRequest } from "./openRequest.ts";

const W = "acme/widget";
const G = "acme/gadget";
const url = (repo: string, n: number) => `https://github.com/${repo}/issues/${n}`;
const node = (repo: string, id: string, kind: GraphNode["kind"], label: string, state: GraphNode["state"], issue: number | null, createdAt: string | null, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id: `${repo}#${id}`, kind, label, state, url: issue === null ? null : url(repo, issue), issue, createdAt, ...extra });
const row = (repo: string, issue: number, title: string, nodes: GraphNode[], closed = false): GraphRow =>
  ({ id: `${repo}#${issue}`, repo, issue, title, closed, closedAt: null, fingerprint: `${repo}${issue}${nodes.map((n) => n.state)}`, nodes, edges: [] });

/** Widget: a spec with two slices (the second needs the owner) and a task. Gadget: one task. */
const SPEC = row(W, 7, "Dark mode", [
  node(W, "7/request", "request", "Request", "done", 7, "2026-12-02T00:00:00Z"),
  node(W, "7/spec", "spec", "Spec", "done", 7, "2026-12-02T00:00:00Z"),
  node(W, "7/plan", "plan", "Plan", "done", 7, "2026-12-02T00:00:00Z"),
  node(W, "7/slice/8", "slice", "Slice #8", "running", 8, "2026-12-02T00:00:00Z", { title: "Add the toggle" }),
  node(W, "7/slice/8/pr", "pr", "PR", "next", null, null),
  node(W, "7/slice/9", "slice", "Slice #9", "blocked", 9, "2026-12-03T00:00:00Z", { title: "Persist the choice", retry: "addReady" }),
  node(W, "7/slice/9/pr", "pr", "PR", "next", null, null),
]);
const TASK = row(W, 10, "Fix the typo", [
  node(W, "10/issue", "issue", "Issue #10", "waiting", 10, "2026-12-05T00:00:00Z", { wait: "waits for a slot" }),
  node(W, "10/issue/pr", "pr", "PR", "next", null, null),
]);
const OTHER = row(G, 4, "Sync it", [node(G, "4/issue", "issue", "Issue #4", "running", 4, "2026-12-01T00:00:00Z"), node(G, "4/issue/pr", "pr", "PR", "next", null, null)]);
const STATE: State = { etag: "e", lastPollAt: "2026-12-10T12:00:00Z", repos: [W, G], rows: [SPEC, TASK, OTHER] };
const WATCHED: WatchedRepo[] = [
  { github: W, path: "/src/widget", state: "watching", live: true },
  { github: G, path: "/src/gadget", state: "watching", live: true },
];

let current: { state: State; repos: WatchedRepo[]; status: number };
let fetchMock: ReturnType<typeof vi.fn>;
function stub(over: Partial<typeof current> = {}) {
  current = { state: STATE, repos: WATCHED, status: 200, ...over };
  fetchMock = vi.fn((path: string) => {
    if (current.status !== 200) return Promise.resolve(new Response("{}", { status: current.status }));
    if (path === "/api/state") return Promise.resolve(new Response(JSON.stringify(current.state), { status: 200 }));
    if (path === "/api/repos") return Promise.resolve(new Response(JSON.stringify(current.repos), { status: 200 }));
    return Promise.resolve(new Response("{}", { status: 404 }));
  });
  vi.stubGlobal("fetch", fetchMock);
}
async function load(over?: Partial<typeof current>, ready = "Fix the typo") {
  stub(over);
  render(<App />);
  await screen.findByRole("button", { name: ready });
}

beforeEach(() => { sessionStorage.clear(); sessionStorage.setItem(TOKEN_KEY, "t"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

const group = (name: string) => screen.getByRole("group", { name });
const rowOf = (name: string) => screen.getByRole("button", { name }).closest("li") as HTMLElement;

describe("F2.1: a group per repo with its open requests", () => {
  it("starts with + New request, then newest first: the task, then the spec with its slices nested under it", async () => {
    await load();
    const widget = group(W);
    const label = (b: HTMLElement) => b.getAttribute("aria-label") ?? b.textContent!.trim();
    const names = within(widget).getAllByRole("button").map(label).filter((n) => n !== `${W} menu`);
    expect(names.slice(0, 4)).toEqual(["+ New request", "Fix the typo", "Dark mode", "Add the toggle"]);
    expect(names.slice(4, 5)).toEqual(["Persist the choice"]);
    // One row per slice, nested in the spec's own row, one mark each; the issue title is the slice's own.
    const nested = within(rowOf("Dark mode")).getAllByRole("button").map(label);
    expect(nested).toEqual(["Dark mode", "Add the toggle", "Persist the choice"]);
    expect(rowOf("Fix the typo").querySelector("[data-mark]")!.getAttribute("data-mark")).toBe("grey");
    expect(rowOf("Add the toggle").querySelector("[data-mark]")!.getAttribute("data-mark")).toBe("spinner");
    expect(rowOf("Persist the choice").querySelector("[data-mark]")!.getAttribute("data-mark")).toBe("amber");
    expect(within(group(G)).getByRole("button", { name: "Sync it" })).toBeTruthy();
    expect(within(widget).queryByText("Sync it")).toBeNull();
  });

  it("hides a closed request and a spec whose slices are all done, and keeps a blocked one", async () => {
    const done = (r: GraphRow): GraphRow => ({ ...r, nodes: r.nodes.map((n) => ({ ...n, state: "done" as const })) });
    await load({ state: { ...STATE, rows: [done(SPEC), { ...done(TASK), closed: true }, row(W, 11, "Stuck one", [node(W, "11/issue", "issue", "Issue #11", "blocked", 11, "2026-12-06T00:00:00Z")])] } }, "Stuck one");
    expect(screen.queryByRole("button", { name: "Dark mode" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Fix the typo" })).toBeNull();
  });

  it("marks each state as the table says: running spinner, waiting and pending grey, your turn and blocked amber, done check; a task shows needs you too", async () => {
    const task = (n: number, title: string, state: GraphNode["state"]) => row(W, n, title, [node(W, `${n}/issue`, "issue", `Issue #${n}`, state, n, `2026-12-0${n % 9}T00:00:00Z`)]);
    const rows = [task(21, "T running", "running"), task(22, "T waiting", "waiting"), task(23, "T pending", "pending"), task(24, "T yourturn", "yourTurn"), task(25, "T blocked", "blocked"), task(26, "T done", "done")];
    await load({ state: { ...STATE, rows } }, "T done");
    const mark = (t: string) => rowOf(t).querySelector("[data-mark]")!.getAttribute("data-mark");
    expect(["T running", "T waiting", "T pending", "T yourturn", "T blocked", "T done"].map(mark)).toEqual(["spinner", "grey", "grey", "amber", "amber", "check"]);
    for (const t of ["T yourturn", "T blocked"]) expect(within(rowOf(t)).getAllByText("needs you")).toHaveLength(1);
    for (const t of ["T running", "T waiting", "T pending", "T done"]) expect(within(rowOf(t)).queryByText("needs you")).toBeNull();
  });

  it("opens a task's page with its current node marked", async () => {
    await load();
    const page = openRequest({ repo: W, title: "Fix the typo" });
    expect(page.getAttribute("aria-label")).toBe(`${W} · Fix the typo`);
    expect(within(page).getAllByTestId("node").filter((n) => n.getAttribute("data-current") === "true").map((n) => n.getAttribute("data-label"))).toEqual(["Issue #10"]);
  });

  it("opens the New request form for that repo from + New request", async () => {
    await load();
    fireEvent.click(within(group(G)).getByRole("button", { name: "+ New request" }));
    expect(screen.getByRole("region", { name: `${G} · New request` })).toBeTruthy();
  });
});

describe("F2.3: Show finished", () => {
  const merged = (r: GraphRow): GraphRow => ({ ...r, closed: true, nodes: r.nodes.map((n) => ({ ...n, state: "done" as const })) });
  const FINISHED = row(W, 12, "Old export", [node(W, "12/issue", "issue", "Issue #12", "done", 12, "2026-11-01T00:00:00Z"), node(W, "12/issue/pr", "pr", "PR", "done", null, null)], true);
  const DONE_SPEC = merged(row(W, 13, "Old spec", [
    node(W, "13/request", "request", "Request", "done", 13, "2026-11-02T00:00:00Z"),
    node(W, "13/slice/14", "slice", "Slice #14", "done", 14, "2026-11-02T00:00:00Z", { title: "Old slice" }), node(W, "13/slice/14/pr", "pr", "PR", "done", null, null),
  ]));

  it("hides a finished task and a finished spec, and lists them, with the other groups untouched, when the group's Show finished is on", async () => {
    await load({ state: { ...STATE, rows: [...STATE.rows, FINISHED, { ...DONE_SPEC, closed: false }] } });
    expect(screen.queryByRole("button", { name: "Old export" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Old spec" })).toBeNull();
    const toggle = within(group(W)).getByRole("button", { name: "Show finished" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(within(group(W)).getByRole("button", { name: "Show finished" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(group(W)).getByRole("button", { name: "Old export" })).toBeTruthy();
    expect(within(group(W)).getByRole("button", { name: "Old spec" })).toBeTruthy();
    expect(within(group(W)).getByRole("button", { name: "Old slice" })).toBeTruthy();
    fireEvent.click(within(group(W)).getByRole("button", { name: "Show finished" }));
    expect(screen.queryByRole("button", { name: "Old export" })).toBeNull();
  });

  it("opens a finished request's page, which still draws every node", async () => {
    await load({ state: { ...STATE, rows: [...STATE.rows, FINISHED] } });
    fireEvent.click(within(group(W)).getByRole("button", { name: "Show finished" }));
    const page = openRequest({ repo: W, title: "Old export" });
    expect(within(page).getAllByTestId("node").map((n) => n.getAttribute("data-label"))).toEqual(["Issue #12", "PR"]);
  });

  it("offers the toggle for a spec with only some slices finished, and lists the finished slice with it", async () => {
    const partly = row(W, 14, "Half done", [
      node(W, "14/request", "request", "Request", "done", 14, "2026-11-03T00:00:00Z"),
      node(W, "14/slice/15", "slice", "Slice #15", "done", 15, "2026-11-03T00:00:00Z", { title: "Shipped slice" }), node(W, "14/slice/15/pr", "pr", "PR", "done", null, null),
      node(W, "14/slice/16", "slice", "Slice #16", "running", 16, "2026-11-03T00:00:00Z", { title: "Open slice" }), node(W, "14/slice/16/pr", "pr", "PR", "next", null, null),
    ]);
    await load({ state: { ...STATE, rows: [...STATE.rows, partly] } });
    expect(within(group(W)).getByRole("button", { name: "Open slice" })).toBeTruthy();
    expect(within(group(W)).queryByRole("button", { name: "Shipped slice" })).toBeNull();
    fireEvent.click(within(group(W)).getByRole("button", { name: "Show finished" }));
    expect(within(group(W)).getByRole("button", { name: "Shipped slice" })).toBeTruthy();
  });

  it("offers no toggle in a group with nothing finished", async () => {
    await load();
    expect(within(group(W)).queryByRole("button", { name: "Show finished" })).toBeNull();
  });
});

describe("F2.6 (first part): the All repos group and the fixed Graph, Inbox and New request items are gone", () => {
  it("has no All repos group", async () => {
    await load();
    expect(screen.queryByRole("group", { name: "All repos" })).toBeNull();
  });
  it("has no Graph item", async () => {
    await load();
    expect(screen.queryByRole("button", { name: "Graph" })).toBeNull();
  });
  it("has no Inbox item", async () => {
    await load();
    expect(screen.queryByRole("button", { name: "Inbox" })).toBeNull();
  });
  it("has no fixed New request item: + New request is the only way in", async () => {
    await load();
    expect(within(group(W)).queryByRole("button", { name: "New request" })).toBeNull();
    expect(within(group(W)).getByRole("button", { name: "+ New request" })).toBeTruthy();
  });
  it("starts a kept Graph or Inbox page at Home", async () => {
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "inbox", repo: W }));
    await load();
    expect(await screen.findByText("Pick a request or add a repository.")).toBeTruthy();
  });
});

describe("F2.2: needs you", () => {
  it("shows the badge on a blocked slice and on its spec, keeps the mark, and shows no count or badge elsewhere", async () => {
    await load();
    const badge = (li: HTMLElement) => within(li).queryAllByText("needs you");
    expect(badge(rowOf("Persist the choice"))).toHaveLength(1);
    // The spec's own row carries one for its slice; the other slice and the task have none.
    expect(within(rowOf("Dark mode")).getAllByText("needs you")).toHaveLength(2);
    expect(within(rowOf("Add the toggle")).queryByText("needs you")).toBeNull();
    expect(badge(rowOf("Fix the typo"))).toHaveLength(0);
    expect(rowOf("Persist the choice").querySelector("[data-mark]")!.getAttribute("data-mark")).toBe("amber");
    // No count: the badges on the spec's row say only `needs you`.
    expect(rowOf("Dark mode").querySelectorAll('[data-slot="sidebar-menu-badge"]')).toHaveLength(1);
    expect(rowOf("Dark mode").querySelector('[data-slot="sidebar-menu-badge"]')!.textContent).toBe("needs you");
  });
});

describe("F2.5: Settings in the footer, and Home", () => {
  it("shows the prompt on Home, and Settings is in the footer", async () => {
    await load();
    expect(screen.getByText("Pick a request or add a repository.")).toBeTruthy();
    const footer = document.querySelector('[data-slot="sidebar-footer"]') as HTMLElement;
    expect(within(footer).getByRole("button", { name: "Settings" })).toBeTruthy();
  });
});

describe("F3.1: a request opens its loop", () => {
  it("shows the row's graph with the current node marked", async () => {
    await load();
    const page = openRequest({ repo: W, title: "Dark mode" });
    expect(page.getAttribute("aria-label")).toBe(`${W} · Dark mode`);
    const nodes = within(page).getAllByTestId("node");
    expect(nodes.map((n) => n.getAttribute("data-label"))).toEqual(["Request", "Spec", "Plan", "Slice #8", "PR", "Slice #9", "PR"]);
    expect(nodes.filter((n) => n.getAttribute("data-current") === "true").map((n) => n.getAttribute("data-label"))).toEqual(["Slice #8"]);
    expect(within(page).queryByText("Fix the typo")).toBeNull();
    expect(within(group(W)).getByRole("button", { name: "Dark mode" }).getAttribute("aria-current")).toBe("page");
  });

  it("F3.2: a blocked slice's page offers Retry on the slice's own issue, and the page reads the state again after it", async () => {
    await load();
    fetchMock.mockImplementation((path: string, init?: RequestInit) => {
      if (path === "/api/actions") return Promise.resolve(new Response(null, { status: 204 }));
      if (path === "/api/state") return Promise.resolve(new Response(JSON.stringify(current.state), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify(current.repos), { status: 200 }));
    });
    const page = openRequest({ repo: W, title: "Persist the choice" });
    fireEvent.click(within(page).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([p]) => p === "/api/actions")).toHaveLength(1));
    const call = fetchMock.mock.calls.find(([p]) => p === "/api/actions") as [string, RequestInit];
    expect(JSON.parse(call[1].body as string)).toEqual({ repo: W, issue: 9, action: "retry" });
    // The action is followed by a fresh read of the state.
    const order = fetchMock.mock.calls.map(([p]) => p as string).filter((p) => p !== "/api/repos");
    await waitFor(() => expect(fetchMock.mock.calls.map(([p]) => p as string).filter((p) => p !== "/api/repos").at(-1)).toBe("/api/state"));
    expect(order.indexOf("/api/actions")).toBeGreaterThan(0);
  });

  it("opens the parent's page from a slice row, with that slice's node marked", async () => {
    await load();
    const page = openRequest({ repo: W, title: "Persist the choice" });
    expect(page.getAttribute("aria-label")).toBe(`${W} · Dark mode`);
    const marked = within(page).getAllByTestId("node").filter((n) => n.getAttribute("data-current") === "true");
    expect(marked.map((n) => n.getAttribute("data-label"))).toEqual(["Slice #9"]);
    expect(within(group(W)).getByRole("button", { name: "Persist the choice" }).getAttribute("aria-current")).toBe("page");
  });

  it("calls only the routes that exist: /api/state and /api/repos", async () => {
    await load();
    openRequest({ repo: W, title: "Dark mode" });
    openRequest({ repo: W, title: "Add the toggle" });
    const paths = new Set((fetchMock.mock.calls as unknown as [string][]).map(([p]) => p));
    expect([...paths].sort()).toEqual(["/api/repos", "/api/state"]);
  });

  it("opens Settings from the footer, which closes the open request", async () => {
    await load();
    openRequest({ repo: W, title: "Dark mode" });
    fireEvent.click(within(document.querySelector('[data-slot="sidebar-footer"]') as HTMLElement).getByRole("button", { name: "Settings" }));
    expect(screen.queryByRole("region", { name: `${W} · Dark mode` })).toBeNull();
    expect(JSON.parse(sessionStorage.getItem("shipit-factory-nav")!)).toMatchObject({ flow: "settings" });
  });
});

describe("F5.2: kept for the tab, dropped when gone", () => {
  it("keeps the open request and the marked slice across a reload", async () => {
    await load();
    openRequest({ repo: W, title: "Persist the choice" });
    cleanup();
    await load();
    const page = await screen.findByRole("region", { name: `${W} · Dark mode` });
    expect(within(page).getAllByTestId("node").filter((n) => n.getAttribute("data-current") === "true").map((n) => n.getAttribute("data-label"))).toEqual(["Slice #9"]);
  });

  it("falls back to Home, and forgets it, when the request is gone", async () => {
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "request-page", repo: W, row: `${W}#99`, node: null }));
    await load();
    expect(await screen.findByText("Pick a request or add a repository.")).toBeTruthy();
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem("shipit-factory-nav")!)).toEqual({ flow: "home", repo: null }));
  });

  it("falls back to Home when the request's repo is gone", async () => {
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "request-page", repo: G, row: `${G}#4`, node: null }));
    await load({ repos: [WATCHED[0]!] });
    expect(await screen.findByText("Pick a request or add a repository.")).toBeTruthy();
  });

  it("falls back to Home when the kept row belongs to another repo than the kept one", async () => {
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "request-page", repo: G, row: `${W}#7`, node: null }));
    await load();
    expect(await screen.findByText("Pick a request or add a repository.")).toBeTruthy();
  });

  it("drops the open request and the collapse choice on a 401", async () => {
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "request-page", repo: W, row: `${W}#7`, node: null }));
    sessionStorage.setItem("shipit-factory-sidebar", "closed");
    stub({ status: 401 });
    render(<App />);
    await screen.findByText("The factory restarted: open the URL it printed");
    expect(sessionStorage.getItem("shipit-factory-nav")).toBeNull();
    expect(sessionStorage.getItem("shipit-factory-sidebar")).toBeNull();
  });
});
