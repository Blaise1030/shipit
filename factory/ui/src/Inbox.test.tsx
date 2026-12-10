import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { Inbox } from "./Inbox.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const url = (repo: string, n: number) => `https://github.com/${repo}/issues/${n}`;
const node = (repo: string, id: string, kind: GraphNode["kind"], label: string, state: GraphNode["state"], issue: number | null, createdAt: string | null, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id: `${repo}#${id}`, kind, label, state, url: issue === null ? null : url(repo, issue), issue, createdAt, ...extra });

function row(repo: string, issue: number, title: string, nodes: GraphNode[]): GraphRow {
  return { id: `${repo}#${issue}`, repo, issue, title, closed: false, closedAt: null, fingerprint: String(issue), nodes, edges: [] };
}

const w = "acme/widget";
const g = "acme/gadget";

/** Two repos; every state a node can have. */
const STATE: State = {
  etag: "e1", lastPollAt: "2026-12-10T12:00:00Z", repos: [w, g],
  rows: [
    row(w, 7, "Dark mode", [
      node(w, "7/request", "request", "Request", "done", 7, "2026-12-03T00:00:00Z"),
      node(w, "7/spec", "spec", "Spec", "yourTurn", 7, "2026-12-03T00:00:00Z", { doc: "spec" }),
      node(w, "7/next", "plan", "Plan", "next", null, null),
    ]),
    row(w, 8, "Export to CSV", [
      node(w, "8/request", "request", "Request", "running", 8, "2026-12-01T00:00:00Z"),
      node(w, "8/next", "spec", "Spec", "next", null, null),
    ]),
    row(g, 4, "Sync", [
      node(g, "4/request", "request", "Request", "done", 4, "2026-12-02T00:00:00Z"),
      // A question has no createdAt of its own: it sorts with its request.
      node(g, "4/q11", "question", "Question #11", "yourTurn", 11, null),
      node(g, "4/spec", "spec", "Spec", "blocked", 4, "2026-12-02T00:00:00Z", { retry: "removeBlocked" }),
      node(g, "4/next", "plan", "Plan", "next", null, null),
    ]),
    row(g, 5, "Themes", [
      node(g, "5/request", "request", "Request", "done", 5, "2026-12-04T00:00:00Z"),
      node(g, "5/spec", "spec", "Spec", "waiting", 5, "2026-12-04T00:00:00Z", { wait: "waits for a free slot" }),
      node(g, "5/next", "plan", "Plan", "next", null, null),
    ]),
    row(w, 9, "Search", [
      node(w, "9/request", "request", "Request", "done", 9, "2026-11-30T00:00:00Z"),
      node(w, "9/spec", "spec", "Spec", "done", 9, "2026-11-30T00:00:00Z"),
      node(w, "9/plan", "plan", "Plan", "yourTurn", 9, "2026-11-30T00:00:00Z", { doc: "plan" }),
      node(w, "9/next", "slice", "Slices", "next", null, null),
    ]),
  ],
};

const items = () => screen.getAllByRole("listitem");
const itemFor = (text: string) => items().find((i) => i.textContent?.includes(text))!;

function stubFetch(status: number, body?: unknown) {
  const fetch = vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

/** The JSON each POST /api/actions sent, with its headers. */
const sent = (fetch: ReturnType<typeof stubFetch>) =>
  (fetch.mock.calls as unknown as [string, RequestInit][]).map(([path, init]) => ({ path, method: init.method, headers: init.headers, body: JSON.parse(init.body as string) as unknown }));

describe("F3.0: the Inbox tab", () => {
  it("lists every yourTurn and blocked node across repos, oldest issue first, each linking to its issue, and no other nodes", () => {
    render(<Inbox state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(items().map((i) => within(i).getByRole("heading").textContent)).toEqual([
      "#9 Search: Plan", "#4 Sync: Question #11", "#4 Sync: Spec", "#7 Dark mode: Spec",
    ]);
    expect(items().map((i) => within(i).getByRole("link").getAttribute("href"))).toEqual([url(w, 9), url(g, 11), url(g, 4), url(w, 7)]);
    expect(items().map((i) => within(i).getByText(/^acme\//).textContent)).toEqual([w, g, g, w]);
    for (const link of screen.getAllByRole("link")) expect(link.getAttribute("target")).toBe("_blank");
  });

  it("says when nothing waits for you", () => {
    render(<Inbox state={{ ...STATE, rows: [STATE.rows[1]!] }} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(screen.getByText("Nothing waits for you.")).toBeTruthy();
  });
});

describe("F3.1, F3.2: actions on a spec or plan awaiting approval", () => {
  it("offers Approve and Request changes only on a spec or plan in yourTurn", () => {
    render(<Inbox state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(within(itemFor("#7 Dark mode")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Approve", "Request changes"]);
    expect(within(itemFor("#9 Search")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Approve", "Request changes"]);
    expect(within(itemFor("Question #11")).queryAllByRole("button")).toEqual([]);
  });

  it("F3.1: Approve posts the approve action with the token, then asks for the state again", async () => {
    const fetch = stubFetch(204);
    const onActed = vi.fn();
    render(<Inbox state={STATE} token="t" onActed={onActed} onRejected={() => {}} />);
    await act(async () => { fireEvent.click(within(itemFor("#7 Dark mode")).getByRole("button", { name: "Approve" })); });
    expect(sent(fetch)).toEqual([{
      path: "/api/actions", method: "POST", headers: { "X-Shipit-Token": "t", "Content-Type": "application/json" },
      body: { repo: w, issue: 7, action: "approve" },
    }]);
    expect(onActed).toHaveBeenCalledTimes(1);
  });

  it("F3.2: Request changes posts the text entered; it can't be sent blank (F3.6)", async () => {
    const fetch = stubFetch(204);
    render(<Inbox state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
    const item = itemFor("#9 Search");
    const button = within(item).getByRole("button", { name: "Request changes" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(within(item).getByRole("textbox", { name: "Changes to request" }), { target: { value: "   " } });
    expect(button.disabled).toBe(true);
    fireEvent.change(within(item).getByRole("textbox", { name: "Changes to request" }), { target: { value: "Tie order?" } });
    await act(async () => { fireEvent.click(button); });
    expect(sent(fetch).map((c) => c.body)).toEqual([{ repo: w, issue: 9, action: "requestChanges", text: "Tie order?" }]);
  });

  it("F3.7, F3.8: shows why an action failed, word for word, and keeps the text to send again", async () => {
    stubFetch(502, { error: "Comment posted; label not added: HTTP 502: Server Error" });
    const onActed = vi.fn();
    render(<Inbox state={STATE} token="t" onActed={onActed} onRejected={() => {}} />);
    const item = itemFor("#9 Search");
    fireEvent.change(within(item).getByRole("textbox", { name: "Changes to request" }), { target: { value: "Tie order?" } });
    await act(async () => { fireEvent.click(within(item).getByRole("button", { name: "Request changes" })); });
    expect(within(item).getByRole("alert").textContent).toBe("Comment posted; label not added: HTTP 502: Server Error");
    expect((within(item).getByRole("textbox") as HTMLTextAreaElement).value).toBe("Tie order?");

    stubFetch(409, { stage: "plan", wait: "running" });
    await act(async () => { fireEvent.click(within(item).getByRole("button", { name: "Request changes" })); });
    expect(within(item).getByRole("alert").textContent).toBe("It has moved on: plan, running");
    // A failed action leaves the state as it was: no refresh asked for.
    expect(onActed).not.toHaveBeenCalled();
  });
});

describe("F3.10: a pending node", () => {
  it("shows the action taken and offers no actions", () => {
    const pending = (n: GraphNode, action: string): GraphNode => ({ ...n, state: "pending", pending: action });
    const rows = STATE.rows.map((r) => ({
      ...r,
      nodes: r.nodes.map((n) => (n.id === `${w}#7/spec` ? pending(n, "approve") : n.id === `${w}#9/plan` ? pending(n, "requestChanges") : n)),
    }));
    render(<Inbox state={{ ...STATE, rows }} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(within(itemFor("#7 Dark mode")).getByText("Approved")).toBeTruthy();
    expect(within(itemFor("#9 Search")).getByText("Changes requested")).toBeTruthy();
    expect(within(itemFor("#7 Dark mode")).queryAllByRole("button")).toEqual([]);
    expect(within(itemFor("#9 Search")).queryAllByRole("button")).toEqual([]);
  });
});
