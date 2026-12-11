import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { Inbox, inboxItems } from "./Inbox.tsx";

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
    render(<Inbox repo={null} state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(items().map((i) => within(i).getByRole("heading").textContent)).toEqual([
      "#9 Search: Plan", "#4 Sync: Question #11", "#4 Sync: Spec", "#7 Dark mode: Spec",
    ]);
    expect(items().map((i) => within(i).getByRole("link").getAttribute("href"))).toEqual([url(w, 9), url(g, 11), url(g, 4), url(w, 7)]);
    expect(items().map((i) => within(i).getByText(/^acme\//).textContent)).toEqual([w, g, g, w]);
    for (const link of screen.getAllByRole("link")) expect(link.getAttribute("target")).toBe("_blank");
  });

  it("says when nothing waits for you", () => {
    render(<Inbox repo={null} state={{ ...STATE, rows: [STATE.rows[1]!] }} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(screen.getByText("Nothing waits for you.")).toBeTruthy();
  });
});

describe("sidebar F2.2: Inbox for a repo", () => {
  it("lists only the items whose issue lives in that repo (a slice's issue in another repo counts there), oldest first", () => {
    const rows = [
      ...STATE.rows,
      row(g, 6, "Gadget slice", [node(g, "6/slice", "slice", "Slice #21", "blocked", 21, "2026-12-05T00:00:00Z", { retry: "removeBlocked" }), { ...node(g, "6/s2", "slice", "Slice #22", "blocked", 22, "2026-12-06T00:00:00Z", { retry: "removeBlocked" }), url: url(w, 22) }]),
    ];
    expect(inboxItems({ ...STATE, rows }, w).map((i) => i.node.label)).toEqual(["Plan", "Spec", "Slice #22"]);
    expect(inboxItems({ ...STATE, rows }, g).map((i) => i.node.label)).toEqual(["Question #11", "Spec", "Slice #21"]);
    expect(inboxItems({ ...STATE, rows }, null)).toHaveLength(6);
  });

  it("shows only that repo's items, and says nothing waits when it has none", () => {
    const { rerender } = render(<Inbox repo={w} state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(items().map((i) => within(i).getByRole("heading").textContent)).toEqual(["#9 Search: Plan", "#7 Dark mode: Spec"]);
    rerender(<Inbox repo="acme/none" state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(screen.getByText("Nothing waits for you.")).toBeTruthy();
  });
});

describe("F3.1, F3.2: actions on a spec or plan awaiting approval", () => {
  it("offers Approve and Request changes only on a spec or plan in yourTurn", () => {
    render(<Inbox repo={null} state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(within(itemFor("#7 Dark mode")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Approve", "Request changes"]);
    expect(within(itemFor("#9 Search")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Approve", "Request changes"]);
    expect(within(itemFor("Question #11")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Answer"]);
  });

  it("F3.1: Approve posts the approve action with the token, then asks for the state again", async () => {
    const fetch = stubFetch(204);
    const onActed = vi.fn();
    render(<Inbox repo={null} state={STATE} token="t" onActed={onActed} onRejected={() => {}} />);
    await act(async () => { fireEvent.click(within(itemFor("#7 Dark mode")).getByRole("button", { name: "Approve" })); });
    expect(sent(fetch)).toEqual([{
      path: "/api/actions", method: "POST", headers: { "X-Shipit-Token": "t", "Content-Type": "application/json" },
      body: { repo: w, issue: 7, action: "approve" },
    }]);
    expect(onActed).toHaveBeenCalledTimes(1);
  });

  it("F3.2: Request changes posts the text entered; it can't be sent blank (F3.6)", async () => {
    const fetch = stubFetch(204);
    render(<Inbox repo={null} state={STATE} token="t" onActed={() => {}} onRejected={() => {}} />);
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
    render(<Inbox repo={null} state={STATE} token="t" onActed={onActed} onRejected={() => {}} />);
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
    render(<Inbox repo={null} state={{ ...STATE, rows }} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(within(itemFor("#7 Dark mode")).getByText("Approved")).toBeTruthy();
    expect(within(itemFor("#9 Search")).getByText("Changes requested")).toBeTruthy();
    expect(within(itemFor("#7 Dark mode")).queryAllByRole("button")).toEqual([]);
    expect(within(itemFor("#9 Search")).queryAllByRole("button")).toEqual([]);
  });
});

describe("F3.3, F3.4, F3.5: answer, retry and review items", () => {
  const pr = (n: number) => `https://github.com/${w}/pull/${n}`;
  /** A question, a blocked spec, a blocked slice that lives in another repo than its row, and an issue in review. */
  const MORE: State = {
    ...STATE,
    rows: [
      row(w, 20, "Sort order", [
        node(w, "20/request", "request", "Request", "done", 20, "2026-12-01T00:00:00Z"),
        node(w, "20/q21", "question", "Question #21", "yourTurn", 21, null),
        node(w, "20/next", "spec", "Spec", "next", null, null),
      ]),
      row(w, 30, "Themes", [
        node(w, "30/request", "request", "Request", "done", 30, "2026-12-02T00:00:00Z"),
        node(w, "30/spec", "spec", "Spec", "blocked", 30, "2026-12-02T00:00:00Z", { retry: "removeBlocked" }),
      ]),
      row(w, 40, "Sync", [
        node(w, "40/plan", "plan", "Plan", "done", 40, "2026-12-03T00:00:00Z"),
        { ...node(w, "40/slice", "slice", "Slice #31", "blocked", 31, "2026-12-03T00:00:00Z", { retry: "addReady" }), url: url(g, 31) },
      ]),
      row(w, 32, "Export", [
        node(w, "32/issue", "issue", "Issue #32", "done", 32, "2026-12-04T00:00:00Z"),
        { ...node(w, "32/issue/pr", "pr", "PR #40", "yourTurn", 32, "2026-12-04T00:00:00Z"), url: pr(40) },
        node(w, "32/issue/merged", "merged", "Merged", "next", null, null),
      ]),
    ],
  };

  it("F3.3: a question offers Answer, which can't be sent blank and posts the answer to the question's issue", async () => {
    const fetch = stubFetch(204);
    const onActed = vi.fn();
    render(<Inbox repo={null} state={MORE} token="t" onActed={onActed} onRejected={() => {}} />);
    const item = itemFor("Question #21");
    const button = within(item).getByRole("button", { name: "Answer" }) as HTMLButtonElement;
    expect(within(item).getAllByRole("button").map((b) => b.textContent)).toEqual(["Answer"]);
    expect(button.disabled).toBe(true);
    fireEvent.change(within(item).getByRole("textbox", { name: "Answer" }), { target: { value: " \n" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(within(item).getByRole("textbox", { name: "Answer" }), { target: { value: "Alphabetic" } });
    await act(async () => { fireEvent.click(button); });
    expect(sent(fetch).map((c) => c.body)).toEqual([{ repo: w, issue: 21, action: "answer", text: "Alphabetic" }]);
    expect(onActed).toHaveBeenCalledTimes(1);
  });

  it("F3.4: a blocked item offers Retry, says to fix what the latest factory comment asks, linking to the issue, and retries the node's own issue in its own repo", async () => {
    const fetch = stubFetch(204);
    render(<Inbox repo={null} state={MORE} token="t" onActed={() => {}} onRejected={() => {}} />);
    for (const [text, href] of [["#30 Themes", url(w, 30)], ["Slice #31", url(g, 31)]] as const) {
      const item = itemFor(text);
      expect(within(item).getAllByRole("button").map((b) => b.textContent)).toEqual(["Retry"]);
      expect(item.textContent).toContain("Fix what the issue's latest factory comment asks first, if anything");
      expect(within(item).getByRole("link", { name: "the issue's latest factory comment" }).getAttribute("href")).toBe(href);
      await act(async () => { fireEvent.click(within(item).getByRole("button", { name: "Retry" })); });
    }
    expect(sent(fetch).map((c) => c.body)).toEqual([{ repo: w, issue: 30, action: "retry" }, { repo: g, issue: 31, action: "retry" }]);
  });

  it("F3.5: a PR in review links to the PR and offers no merge button, or any other", () => {
    render(<Inbox repo={null} state={MORE} token="t" onActed={() => {}} onRejected={() => {}} />);
    const item = itemFor("#32 Export");
    expect(within(item).getByRole("link", { name: "PR #40 on GitHub" }).getAttribute("href")).toBe(pr(40));
    expect(within(item).queryAllByRole("button")).toEqual([]);
    expect(item.textContent).toContain("Review and merge it on GitHub");
  });

  it("F3.10: an answered or retried node shows so", () => {
    const pending = (n: GraphNode, action: string): GraphNode => ({ ...n, state: "pending", pending: action });
    const rows = MORE.rows.map((r) => ({
      ...r,
      nodes: r.nodes.map((n) => (n.id === `${w}#20/q21` ? pending(n, "answer") : n.id === `${w}#30/spec` ? pending(n, "retry") : n)),
    }));
    render(<Inbox repo={null} state={{ ...MORE, rows }} token="t" onActed={() => {}} onRejected={() => {}} />);
    expect(within(itemFor("Question #21")).getByText("Answered")).toBeTruthy();
    expect(within(itemFor("#30 Themes")).getByText("Retried")).toBeTruthy();
  });
});
