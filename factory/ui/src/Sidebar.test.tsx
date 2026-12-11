// The sidebar layout (docs/specs/2026-12-12-factory-sidebar.md): groups, the current item, badges, collapse,
// what each view gets, the Terminal kept per repo, the region names. The real App with fetch stubbed.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import type { WatchedRepo } from "../../src/repos.ts";
import App from "./App.tsx";
import { TOKEN_KEY } from "./lib/api.ts";
import { openFlow } from "./openFlow.ts";

const xterm = vi.hoisted(() => ({ instances: 0 }));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80; rows = 24;
    constructor() { xterm.instances++; }
    onData() {} onResize() {} open() {} loadAddon() {} focus() {} write() {} dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  binaryType = "";
  closed = false;
  onopen: (() => void) | null = null;
  url: string;
  constructor(url: string) { this.url = url; FakeSocket.all.push(this); }
  send() {}
  close() { this.closed = true; }
}

const W = "acme/widget";
const G = "acme/gadget";
const url = (repo: string, n: number) => `https://github.com/${repo}/issues/${n}`;
const node = (repo: string, id: string, kind: GraphNode["kind"], label: string, state: GraphNode["state"], issue: number, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id: `${repo}#${id}`, kind, label, state, url: url(repo, issue), issue, createdAt: "2026-12-01T00:00:00Z", ...extra });
const row = (repo: string, issue: number, title: string, nodes: GraphNode[]): GraphRow =>
  ({ id: `${repo}#${issue}`, repo, issue, title, closed: false, closedAt: null, fingerprint: `${repo}${issue}`, nodes, edges: [] });

/** Widget: one spec waiting (yourTurn), one blocked, one pending. Gadget: one row; its slice sits in an issue of widget. */
const STATE: State = {
  etag: "e", lastPollAt: "2026-12-10T12:00:00Z", repos: [W, G],
  rows: [
    row(W, 7, "Dark mode", [node(W, "7/spec", "spec", "Spec", "yourTurn", 7, { doc: "spec" })]),
    row(W, 8, "Export", [node(W, "8/spec", "spec", "Spec", "blocked", 8, { retry: "removeBlocked" }), node(W, "8/plan", "plan", "Plan", "pending", 8, { pending: "approve" })]),
    row(G, 4, "Sync", [
      node(G, "4/request", "request", "Request", "running", 4),
      // A slice whose issue lives in widget: its action targets widget, so it counts there (F2.2).
      node(G, "4/slice", "slice", "Slice #20", "blocked", 20, { url: url(W, 20), retry: "removeBlocked" }),
    ]),
  ],
};

const WATCHED: WatchedRepo[] = [
  { github: W, path: "/src/widget", state: "watching", live: true },
  { github: G, path: "/src/gadget", state: "watching", live: true },
];
const TERMINAL = {
  available: true, folders: ["/src/widget", "/src/gadget", "/wt/acme-widget/issue-7"], command: "claude", models: ["Default"],
  folderRepos: { "/src/widget": W, "/src/gadget": G, "/wt/acme-widget/issue-7": W },
};

let watched: WatchedRepo[] | "never";
let fetchMock: ReturnType<typeof vi.fn>;
function stub(opts: { state?: State; repos?: WatchedRepo[] | "never"; status?: number } = {}) {
  watched = opts.repos ?? WATCHED;
  fetchMock = vi.fn((path: string, init?: RequestInit) => {
    if (opts.status !== undefined) return Promise.resolve(new Response("{}", { status: opts.status }));
    if (path === "/api/state") return Promise.resolve(new Response(JSON.stringify(opts.state ?? STATE), { status: 200 }));
    if (path === "/api/repos") return watched === "never" ? new Promise<Response>(() => {}) : Promise.resolve(new Response(JSON.stringify(watched), { status: 200 }));
    if (path === "/api/terminal") return Promise.resolve(new Response(JSON.stringify(init?.method === "POST" ? { id: "f".repeat(32) } : TERMINAL), { status: 200 }));
    if (path === "/api/settings") return Promise.resolve(new Response(JSON.stringify({ concurrency: 2, pollIntervalSeconds: 600, runTimeoutMinutes: 45, models: {}, repos: [] }), { status: 200 }));
    if (path === "/api/github/repos") return Promise.resolve(new Response(JSON.stringify({ repos: [], truncated: false }), { status: 200 }));
    return Promise.resolve(new Response("{}", { status: 404 }));
  });
  vi.stubGlobal("fetch", fetchMock);
}

async function load(opts?: Parameters<typeof stub>[0]) {
  stub(opts);
  render(<App />);
  if (opts?.status === undefined) await screen.findByRole("group", { name: "Factory" });
}

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(TOKEN_KEY, "t");
  FakeSocket.all = [];
  xterm.instances = 0;
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const items = (group: HTMLElement) => within(group).getAllByRole("button").map((b) => b.textContent!.trim());
const group = (name: string) => screen.getByRole("group", { name });
const current = () => screen.getAllByRole("button").filter((b) => b.getAttribute("aria-current") === "page");

describe("F1.1: the sidebar replaces the tab bar", () => {
  it("shows the sidebar with shipit factory and Last poll, a content header with the page name, and no tabs", async () => {
    await load();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    const side = document.querySelector('[data-slot="sidebar"]')!;
    expect(side.getAttribute("data-variant")).toBe("inset");
    expect(within(side as HTMLElement).getByText("shipit factory")).toBeTruthy();
    expect(within(side as HTMLElement).getByText(`Last poll ${new Date(STATE.lastPollAt!).toLocaleTimeString()}`)).toBeTruthy();
    const inset = document.querySelector('[data-slot="sidebar-inset"]') as HTMLElement;
    expect(within(inset).getByRole("heading", { name: "Graph" })).toBeTruthy();
    expect(within(inset).getByRole("button", { name: "Toggle Sidebar" })).toBeTruthy();
  });
});

describe("F1.2, F1.3: the groups", () => {
  it("lists All repos (Graph, Inbox), then a group per repo in the API's order (four items), then Factory (Repos, Settings)", async () => {
    await load();
    const names = screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"));
    expect(names).toEqual(["All repos", W, G, "Factory"]);
    expect(items(group("All repos"))).toEqual(["Graph", "Inbox"]);
    expect(items(group(W))).toEqual(["Graph", "Inbox", "New request", "Terminal"]);
    expect(items(group(G))).toEqual(["Graph", "Inbox", "New request", "Terminal"]);
    expect(items(group("Factory"))).toEqual(["Repos", "Settings"]);
  });

  it("takes the groups from GET /api/repos, not state.repos: a repo added since the last poll has its group, with a badge, and disabled items", async () => {
    await load({ repos: [...WATCHED, { github: "acme/new", path: "/src/new", state: null, live: false }] });
    const added = group("acme/new");
    expect(within(added).getByText("waiting for the next poll")).toBeTruthy();
    for (const b of within(added).getAllByRole("button")) expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(within(group(W)).queryByText("waiting for the next poll")).toBeNull();
    expect(within(group(W)).getAllByRole("button").every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
  });
});

describe("F1.4: the current item", () => {
  it("starts at All repos > Graph, and a click moves aria-current to that one item and shows its view", async () => {
    await load();
    expect(current().map((b) => b.textContent!.trim())).toEqual(["Graph"]);
    expect(within(group("All repos")).getByRole("button", { name: "Graph" }).getAttribute("aria-current")).toBe("page");
    const region = openFlow({ repo: G, flow: "Inbox" });
    expect(region.getAttribute("aria-label")).toBe(`${G} · Inbox`);
    expect(current()).toHaveLength(1);
    expect(within(group(G)).getByRole("button", { name: "Inbox" }).getAttribute("aria-current")).toBe("page");
  });
});

describe("F1.5, F1.6: collapse and the kept current item", () => {
  it("collapses with the trigger, keeps that in sessionStorage, and starts collapsed on the next load", async () => {
    await load();
    const side = () => document.querySelector('[data-slot="sidebar"]') as HTMLElement;
    expect(side().getAttribute("data-state")).toBe("expanded");
    fireEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(side().getAttribute("data-state")).toBe("collapsed");
    cleanup();
    await load();
    expect(side().getAttribute("data-state")).toBe("collapsed");
  });

  it("keeps the current item for the browser tab, and uses it on the next load once its repo is in the list", async () => {
    await load();
    openFlow({ repo: G, flow: "Inbox" });
    cleanup();
    await load();
    await waitFor(() => expect(within(group(G)).getByRole("button", { name: "Inbox" }).getAttribute("aria-current")).toBe("page"));
    expect(screen.getByRole("region", { name: `${G} · Inbox` })).toBeTruthy();
  });

  it("shows All repos > Graph until GET /api/repos has answered, and when the kept repo is gone", async () => {
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "inbox", repo: G }));
    stub({ repos: "never" });
    const first = render(<App />);
    await screen.findByRole("region", { name: "Graph" });
    expect(screen.queryByRole("region", { name: `${G} · Inbox` })).toBeNull();
    first.unmount();
    sessionStorage.setItem("shipit-factory-nav", JSON.stringify({ flow: "inbox", repo: "acme/gone" }));
    await load();
    await screen.findByRole("region", { name: "Graph" });
    expect(current().map((b) => b.textContent!.trim())).toEqual(["Graph"]);
  });
});

describe("F1.6: the repo list changes", () => {
  it("falls back to All repos > Graph when the current item's repo leaves the list (Stop watching), and keeps that", async () => {
    await load();
    openFlow({ repo: G, flow: "Inbox" });
    watched = [WATCHED[0]!];
    await screen.findByRole("region", { name: "Graph" }, { timeout: 8000 });
    expect(screen.queryByRole("group", { name: G })).toBeNull();
    expect(current().map((b) => b.textContent!.trim())).toEqual(["Graph"]);
    expect(JSON.parse(sessionStorage.getItem("shipit-factory-nav")!)).toEqual({ flow: "graph", repo: null });
  }, 12000);
});

describe("F1.7: the content region", () => {
  it("is named for the page: <Flow> for All repos and Factory pages, <owner/name> · <Flow> for a repo", async () => {
    await load();
    expect(screen.getByRole("region", { name: "Graph" })).toBeTruthy();
    const name = (el: HTMLElement) => el.getAttribute("aria-label");
    expect(name(openFlow({ flow: "Inbox" }))).toBe("Inbox");
    expect(name(openFlow({ repo: W, flow: "Graph" }))).toBe(`${W} · Graph`);
    expect(name(openFlow({ repo: G, flow: "New request" }))).toBe(`${G} · New request`);
    expect(name(openFlow({ flow: "Repos" }))).toBe("Repos");
    expect(name(openFlow({ flow: "Settings" }))).toBe("Settings");
    expect(screen.getAllByRole("region")).toHaveLength(1); // one panel, named for the page
  });
});

describe("F2.1: Graph for a repo", () => {
  it("shows only that repo's rows, All repos shows every row, and the repo dropdown is gone", async () => {
    await load();
    const all = within(screen.getByRole("region", { name: "Graph" }));
    expect(all.getByText("#7 Dark mode")).toBeTruthy();
    expect(all.getByText("#4 Sync")).toBeTruthy();
    expect(all.queryByRole("combobox")).toBeNull();
    expect(screen.queryByLabelText("Repo")).toBeNull();
    const widget = within(openFlow({ repo: W, flow: "Graph" }));
    expect(widget.getByText("#7 Dark mode")).toBeTruthy();
    expect(widget.queryByText("#4 Sync")).toBeNull();
    expect(widget.getByLabelText("Show finished")).toBeTruthy();
  });

  it("says `No requests for <repo> yet.` when a scoped repo has no rows", async () => {
    await load({ state: { ...STATE, rows: STATE.rows.filter((r) => r.repo === W) } });
    expect(within(openFlow({ repo: G, flow: "Graph" })).getByText(`No requests for ${G} yet.`)).toBeTruthy();
  });
});

describe("F2.2: Inbox for a repo and its badge", () => {
  it("lists a repo's items by the repo of the node's URL (a slice in another repo's issue), and All repos lists every item", async () => {
    await load();
    const widget = within(openFlow({ repo: W, flow: "Inbox" }));
    expect(widget.getByText("#7 Dark mode: Spec")).toBeTruthy();
    expect(widget.getByText("#4 Sync: Slice #20")).toBeTruthy(); // its issue is widget's
    const gadget = within(openFlow({ repo: G, flow: "Inbox" }));
    expect(gadget.getByText("Nothing waits for you.")).toBeTruthy();
    const all = within(openFlow({ flow: "Inbox" }));
    expect(all.getAllByRole("heading", { level: 3 })).toHaveLength(4);
  });

  it("counts yourTurn and blocked items in the badge (not pending), per repo with the slice in its own repo, a total for All repos, none at 0", async () => {
    await load();
    const badge = (g: string, item: string) => within(group(g)).getByRole("button", { name: item }).parentElement!.querySelector('[data-slot="sidebar-menu-badge"]')?.textContent ?? null;
    expect(badge(W, "Inbox")).toBe("3"); // yourTurn spec, blocked spec, the slice; the pending plan is not counted
    expect(badge(G, "Inbox")).toBeNull();
    expect(badge("All repos", "Inbox")).toBe("3");
  });
});

describe("F2.2: the badge leaves pending out", () => {
  it("shows no badge for a repo whose only item is pending, though its Inbox lists it", async () => {
    await load({ state: { ...STATE, rows: [STATE.rows[1]!].map((r) => ({ ...r, nodes: r.nodes.filter((n) => n.state === "pending") })) } });
    expect(within(group(W)).getByRole("button", { name: "Inbox" }).parentElement!.querySelector('[data-slot="sidebar-menu-badge"]')).toBeNull();
    expect(within(openFlow({ repo: W, flow: "Inbox" })).getByText("#8 Export: Plan")).toBeTruthy();
  });
});

describe("F2.3: New request under a repo", () => {
  it("has the Repo field set to that repo and fixed, and sends it", async () => {
    await load();
    const form = within(openFlow({ repo: G, flow: "New request" }));
    const field = form.getByLabelText("Repo") as HTMLInputElement;
    expect(field.value).toBe(G);
    expect(form.queryByRole("combobox", { name: "Repo" })).toBeNull();
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(form.getByLabelText("Request"), { target: { value: "X" } });
    fetchMock.mockImplementation(async (path: string) => (path === "/api/requests" ? new Response(JSON.stringify({ number: 1, url: url(G, 1) }), { status: 201 }) : new Response("{}", { status: 404 })));
    await act(async () => { fireEvent.click(form.getByRole("button", { name: "Send request" })); });
    const sent = (fetchMock.mock.calls as unknown as [string, RequestInit][]).find(([path]) => path === "/api/requests")!;
    expect(JSON.parse(sent[1].body as string)).toMatchObject({ repo: G, title: "T" });
  });

  it("is disabled for a repo that isn't live, with Available after the next poll on it; there is none under All repos", async () => {
    await load({ repos: [WATCHED[0]!, { github: G, path: "/src/gadget", state: null, live: false }] });
    const item = within(group(G)).getByRole("button", { name: "New request" }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.getAttribute("title")).toBe("Available after the next poll");
    expect(within(group("All repos")).queryByRole("button", { name: "New request" })).toBeNull();
  });
});

describe("F2.3: a draft stays with its repo", () => {
  it("starts New request empty when you switch from one repo's to another's, so a draft for one is never sent to the other", async () => {
    await load();
    const first = within(openFlow({ repo: G, flow: "New request" }));
    fireEvent.change(first.getByLabelText("Title"), { target: { value: "Draft for gadget" } });
    const second = within(openFlow({ repo: W, flow: "New request" }));
    expect((second.getByLabelText("Title") as HTMLInputElement).value).toBe("");
    expect((second.getByLabelText("Repo") as HTMLInputElement).value).toBe(W);
  });
});

describe("F3.2: a new token after a restart starts at the beginning", () => {
  it("shows All repos > Graph, with no Terminal kept from before, once the new URL's token is taken", async () => {
    await load();
    openFlow({ repo: G, flow: "Terminal" });
    await within(screen.getByRole("region", { name: `${G} · Terminal` })).findByRole("combobox", { name: "Folder" });
    cleanup();
    stub({ status: 401 });
    const view = render(<App />);
    await screen.findByRole("alert");
    stub();
    window.location.hash = "#token=ab";
    await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await screen.findByRole("group", { name: "Factory" });
    expect(screen.getByRole("region", { name: "Graph" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: `${G} · Terminal` })).toBeNull();
    view.unmount();
    window.history.replaceState(null, "", "/");
  });
});

describe("F2.4, F2.5: Terminal per repo", () => {
  const folder = (region: HTMLElement) => within(region).findByRole("combobox", { name: "Folder" });

  it("lists only that repo's path and its worktrees in Folder", async () => {
    await load();
    const widget = openFlow({ repo: W, flow: "Terminal" });
    const box = await folder(widget);
    await act(async () => { fireEvent.click(box); });
    expect(screen.getAllByRole("option", { hidden: true }).map((o) => o.textContent!.trim())).toEqual(["/src/widget", "/wt/acme-widget/issue-7"]);
  });

  it("mounts one Terminal per repo on first open and keeps it: switching ends no session, and the second repo's is separate", async () => {
    await load();
    const terminalReads = () => fetchMock.mock.calls.filter(([p]) => p === "/api/terminal").length;
    expect(terminalReads()).toBe(0); // no Terminal is mounted until its item is opened
    const widget = openFlow({ repo: W, flow: "Terminal" });
    await folder(widget);
    expect(terminalReads()).toBe(1);
    await act(async () => { fireEvent.click(within(widget).getByRole("button", { name: "Start" })); });
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    expect(FakeSocket.all[0]!.url).toContain("/api/terminal/");

    openFlow({ repo: W, flow: "Graph" });
    openFlow({ repo: G, flow: "Inbox" });
    expect(FakeSocket.all[0]!.closed).toBe(false);
    expect(screen.queryByRole("region", { name: `${W} · Terminal` })).toBeNull(); // hidden, not unmounted

    const gadget = openFlow({ repo: G, flow: "Terminal" });
    await folder(gadget);
    expect((within(gadget).getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(false); // its own state
    openFlow({ repo: W, flow: "Terminal" });
    expect(FakeSocket.all[0]!.closed).toBe(false);
    expect(within(screen.getByRole("region", { name: `${W} · Terminal` })).getByRole("button", { name: "Start" }).hasAttribute("disabled")).toBe(true); // still running
    expect(FakeSocket.all).toHaveLength(1);
  });
});

describe("F3.1: factory-wide pages", () => {
  it("opens Repos and Settings from the Factory group, unfiltered", async () => {
    await load();
    expect(await within(openFlow({ flow: "Settings" })).findByLabelText("Build model")).toBeTruthy();
    expect(await within(openFlow({ flow: "Repos" })).findByRole("heading", { name: "Watching", level: 2 })).toBeTruthy();
  });
});

describe("F3.2: a rejected token", () => {
  it("shows no sidebar, clears the kept current item, and says the factory restarted", async () => {
    await load();
    openFlow({ repo: G, flow: "Inbox" });
    fireEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sessionStorage.getItem("shipit-factory-nav")).not.toBeNull();
    expect(sessionStorage.getItem("shipit-factory-sidebar")).toBe("closed");
    cleanup();
    stub({ status: 401 });
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toBe("The factory restarted: open the URL it printed");
    expect(document.querySelector('[data-slot="sidebar"]')).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
    expect(sessionStorage.getItem("shipit-factory-nav")).toBeNull();
    expect(sessionStorage.getItem("shipit-factory-sidebar")).toBeNull();
  });

  it("shows no sidebar without a token", () => {
    sessionStorage.clear();
    stub();
    render(<App />);
    expect(screen.getByRole("alert").textContent).toBe("Open the URL that shipit-factory start printed");
    expect(document.querySelector('[data-slot="sidebar"]')).toBeNull();
  });
});
