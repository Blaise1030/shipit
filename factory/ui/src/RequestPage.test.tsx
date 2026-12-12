// A request's page (requests-sidebar F3.2): the action for each node that waits on the owner, as the Inbox gave it (P3-F3).
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphNode, GraphRow } from "../../src/graph.ts";
import { RequestPage } from "./RequestPage.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const w = "acme/widget";
const g = "acme/gadget";
const url = (repo: string, n: number) => `https://github.com/${repo}/issues/${n}`;
const node = (id: string, kind: GraphNode["kind"], label: string, state: GraphNode["state"], issue: number | null, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id: `${w}#${id}`, kind, label, state, url: issue === null ? null : url(w, issue), issue, createdAt: issue === null ? null : "2026-12-01T00:00:00Z", ...extra });
const row = (issue: number, title: string, nodes: GraphNode[]): GraphRow =>
  ({ id: `${w}#${issue}`, repo: w, issue, title, closed: false, closedAt: null, fingerprint: String(issue), nodes, edges: [] });

const page = (r: GraphRow, over: { onActed?: () => void; onRejected?: () => void; node?: string | null } = {}) =>
  render(<RequestPage row={r} node={over.node ?? null} token="t" onActed={over.onActed ?? (() => {})} onRejected={over.onRejected ?? (() => {})} />);

const spec = (state: GraphNode["state"], extra: Partial<GraphNode> = {}) =>
  row(7, "Dark mode", [node("7/request", "request", "Request", "done", 7), node("7/spec", "spec", "Spec", state, 7, { doc: "spec", ...extra }), node("7/next", "plan", "Plan", "next", null)]);
const plan = () =>
  row(9, "Search", [node("9/request", "request", "Request", "done", 9), node("9/spec", "spec", "Spec", "done", 9), node("9/plan", "plan", "Plan", "yourTurn", 9, { doc: "plan" })]);

function stubFetch(status: number, body?: unknown) {
  const fetch = vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const sent = (fetch: ReturnType<typeof stubFetch>) =>
  (fetch.mock.calls as unknown as [string, RequestInit][]).map(([path, init]) => ({ path, method: init.method, headers: init.headers, body: JSON.parse(init.body as string) as unknown }));
const actions = () => screen.getByRole("region", { name: "Actions" });
const buttons = () => within(actions()).queryAllByRole("button").map((b) => b.textContent);

describe("F3.2: the page shows the action for the node that waits", () => {
  it("draws the loop and, under it, Approve and Request changes on a spec awaiting approval; no action on the other nodes", () => {
    page(spec("yourTurn"));
    expect(screen.getAllByTestId("node")).toHaveLength(3);
    expect(buttons()).toEqual(["Approve", "Request changes"]);
    expect(within(actions()).getByRole("heading").textContent).toBe("#7 Dark mode: Spec");
    expect(within(actions()).getByRole("link", { name: "#7 on GitHub" }).getAttribute("href")).toBe(url(w, 7));
  });

  it("says nothing waits for you when no node does", () => {
    page(spec("running"));
    expect(within(actions()).getByText("Nothing waits for you.")).toBeTruthy();
    expect(buttons()).toEqual([]);
  });

  it("approve: posts the approve action with the token, then asks for the state again", async () => {
    const fetch = stubFetch(204);
    const onActed = vi.fn();
    page(spec("yourTurn"), { onActed });
    await act(async () => { fireEvent.click(within(actions()).getByRole("button", { name: "Approve" })); });
    expect(sent(fetch)).toEqual([{
      path: "/api/actions", method: "POST", headers: { "X-Shipit-Token": "t", "Content-Type": "application/json" },
      body: { repo: w, issue: 7, action: "approve" },
    }]);
    expect(onActed).toHaveBeenCalledTimes(1);
  });

  it("request changes: posts the text entered, and can't be sent blank", async () => {
    const fetch = stubFetch(204);
    page(plan());
    const button = within(actions()).getByRole("button", { name: "Request changes" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(within(actions()).getByRole("textbox", { name: "Changes to request" }), { target: { value: "   " } });
    expect(button.disabled).toBe(true);
    fireEvent.change(within(actions()).getByRole("textbox", { name: "Changes to request" }), { target: { value: "Tie order?" } });
    await act(async () => { fireEvent.click(button); });
    expect(sent(fetch).map((c) => c.body)).toEqual([{ repo: w, issue: 9, action: "requestChanges", text: "Tie order?" }]);
  });

  it("a failed or stale action shows why, word for word, keeps the text, and asks for no refresh", async () => {
    stubFetch(502, { error: "Comment posted; label not added: HTTP 502: Server Error" });
    const onActed = vi.fn();
    page(plan(), { onActed });
    fireEvent.change(within(actions()).getByRole("textbox", { name: "Changes to request" }), { target: { value: "Tie order?" } });
    await act(async () => { fireEvent.click(within(actions()).getByRole("button", { name: "Request changes" })); });
    expect(within(actions()).getByRole("alert").textContent).toBe("Comment posted; label not added: HTTP 502: Server Error");
    expect((within(actions()).getByRole("textbox") as HTMLTextAreaElement).value).toBe("Tie order?");
    stubFetch(409, { stage: "plan", wait: "running" });
    await act(async () => { fireEvent.click(within(actions()).getByRole("button", { name: "Request changes" })); });
    expect(within(actions()).getByRole("alert").textContent).toBe("It has moved on: plan, running");
    expect(onActed).not.toHaveBeenCalled();
  });

  it("a rejected token goes to onRejected, not to the item's error", async () => {
    stubFetch(401);
    const onRejected = vi.fn();
    page(spec("yourTurn"), { onRejected });
    await act(async () => { fireEvent.click(within(actions()).getByRole("button", { name: "Approve" })); });
    expect(onRejected).toHaveBeenCalledTimes(1);
    expect(within(actions()).queryByRole("alert")).toBeNull();
  });

  it("a pending node shows the action taken and offers no actions", () => {
    page(spec("pending", { pending: "approve" }));
    expect(within(actions()).getByText("Approved")).toBeTruthy();
    expect(buttons()).toEqual([]);
    cleanup();
    page({ ...plan(), nodes: plan().nodes.map((n) => (n.kind === "plan" ? { ...n, state: "pending" as const, pending: "requestChanges" } : n)) });
    expect(within(actions()).getByText("Changes requested")).toBeTruthy();
  });

  it("answer: a question offers Answer, which can't be sent blank and posts to the question's issue", async () => {
    const fetch = stubFetch(204);
    const onActed = vi.fn();
    page(row(20, "Sort order", [node("20/request", "request", "Request", "done", 20), node("20/q21", "question", "Question #21", "yourTurn", 21), node("20/next", "spec", "Spec", "next", null)]), { onActed });
    const button = within(actions()).getByRole("button", { name: "Answer" }) as HTMLButtonElement;
    expect(buttons()).toEqual(["Answer"]);
    expect(button.disabled).toBe(true);
    fireEvent.change(within(actions()).getByRole("textbox", { name: "Answer" }), { target: { value: " \n" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(within(actions()).getByRole("textbox", { name: "Answer" }), { target: { value: "Alphabetic" } });
    await act(async () => { fireEvent.click(button); });
    expect(sent(fetch).map((c) => c.body)).toEqual([{ repo: w, issue: 21, action: "answer", text: "Alphabetic" }]);
    expect(onActed).toHaveBeenCalledTimes(1);
  });

  it("answered: an answered question shows so", () => {
    page(row(20, "Sort order", [node("20/q21", "question", "Question #21", "pending", 21, { pending: "answer" })]));
    expect(within(actions()).getByText("Answered")).toBeTruthy();
  });

  it("retry: a blocked slice offers Retry on its own issue in its own repo, and says to fix what the latest factory comment asks", async () => {
    const fetch = stubFetch(204);
    const slice = { ...node("40/slice", "slice", "Slice #31", "blocked", 31, { retry: "addReady" }), url: url(g, 31) };
    const onActed = vi.fn();
    page(row(40, "Sync", [node("40/plan", "plan", "Plan", "done", 40), slice]), { node: slice.id, onActed });
    expect(buttons()).toEqual(["Retry"]);
    expect(actions().textContent).toContain("Fix what the issue's latest factory comment asks first, if anything");
    expect(within(actions()).getByRole("link", { name: "the issue's latest factory comment" }).getAttribute("href")).toBe(url(g, 31));
    await act(async () => { fireEvent.click(within(actions()).getByRole("button", { name: "Retry" })); });
    expect(sent(fetch).map((c) => c.body)).toEqual([{ repo: g, issue: 31, action: "retry" }]);
    expect(onActed).toHaveBeenCalledTimes(1);
  });

  it("retried: a retried node shows so", () => {
    page(row(30, "Themes", [node("30/spec", "spec", "Spec", "pending", 30, { pending: "retry" })]));
    expect(within(actions()).getByText("Retried")).toBeTruthy();
  });

  it("a PR in review links to the PR and offers no merge button, or any other", () => {
    const pr = { ...node("32/issue/pr", "pr", "PR #40", "yourTurn", 32), url: `https://github.com/${w}/pull/40` };
    page(row(32, "Export", [node("32/issue", "issue", "Issue #32", "done", 32), pr, node("32/issue/merged", "merged", "Merged", "next", null)]));
    expect(within(actions()).getByRole("link", { name: "PR #40 on GitHub" }).getAttribute("href")).toBe(`https://github.com/${w}/pull/40`);
    expect(buttons()).toEqual([]);
    expect(actions().textContent).toContain("Review and merge it on GitHub");
  });

  it("lists every node of the request that waits, in the loop's order", () => {
    page(row(50, "Both", [node("50/request", "request", "Request", "done", 50), node("50/q51", "question", "Question #51", "yourTurn", 51), node("50/spec", "spec", "Spec", "blocked", 50, { retry: "removeBlocked" })]));
    expect(within(actions()).getAllByRole("heading").map((h) => h.textContent)).toEqual(["#50 Both: Question #51", "#50 Both: Spec"]);
    expect(buttons()).toEqual(["Answer", "Retry"]);
  });
});
