// The sidebar's request rows (requests-sidebar F2.1, F2.2, F3.1): what a repo's group lists, in what order, with what mark.
import { describe, expect, it } from "vitest";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { currentNode, requestsFor } from "./requests.ts";

const W = "acme/widget";
const url = (n: number) => `https://github.com/${W}/issues/${n}`;
const node = (id: string, kind: GraphNode["kind"], state: GraphNode["state"], issue: number | null, createdAt: string | null, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind, label: kind, state, url: issue === null ? null : url(issue), issue, createdAt, ...extra });
const row = (repo: string, issue: number, title: string, nodes: GraphNode[], closed = false): GraphRow =>
  ({ id: `${repo}#${issue}`, repo, issue, title, closed, closedAt: null, fingerprint: `${repo}${issue}`, nodes, edges: [] });
const state = (rows: GraphRow[]): State => ({ etag: "e", lastPollAt: null, repos: [W], rows });

/** A task: one issue lane, issue then PR then merged. */
const task = (issue: number, title: string, createdAt: string, own: GraphNode["state"], pr: GraphNode["state"] = "next", closed = false): GraphRow =>
  row(W, issue, title, [
    node(`${W}#${issue}/issue`, "issue", own, issue, createdAt),
    node(`${W}#${issue}/issue/pr`, "pr", pr, null, null),
    node(`${W}#${issue}/issue/merged`, "merged", pr === "done" ? "done" : "next", null, null),
  ], closed);

/** A spec request with slices: each `[issue, title, slice state, pr state]`, in the order given. */
const spec = (issue: number, title: string, createdAt: string, slices: [number, string, GraphNode["state"], GraphNode["state"]][]): GraphRow => {
  const id = `${W}#${issue}`;
  const nodes = [
    node(`${id}/request`, "request", "done", issue, createdAt), node(`${id}/spec`, "spec", "done", issue, createdAt), node(`${id}/plan`, "plan", "done", issue, createdAt),
    ...slices.flatMap(([n, t, own, pr]) => [
      node(`${id}/slice/${W}#${n}`, "slice", own, n, createdAt, { title: t }),
      node(`${id}/slice/${W}#${n}/pr`, "pr", pr, null, null),
    ]),
  ];
  return row(W, issue, title, nodes);
};

describe("F2.1: a repo's open requests", () => {
  it("lists them newest first, a spec with its slices nested oldest first (the row's own order), and a task", () => {
    const s = state([
      task(5, "Old task", "2026-12-01T00:00:00Z", "waiting"),
      spec(7, "Dark mode", "2026-12-03T00:00:00Z", [[8, "Add toggle", "running", "next"], [9, "Persist choice", "waiting", "next"]]),
      task(6, "New task", "2026-12-05T00:00:00Z", "waiting"),
    ]);
    const list = requestsFor(s, W);
    expect(list.map((r) => r.title)).toEqual(["New task", "Dark mode", "Old task"]);
    expect(list.map((r) => r.kind)).toEqual(["task", "spec", "task"]);
    expect(list[1]!.slices.map((x) => [x.issue, x.title])).toEqual([[8, "Add toggle"], [9, "Persist choice"]]);
    expect(list[0]!.slices).toEqual([]);
  });

  it("lists only the group's repo", () => {
    const other: GraphRow = { ...task(5, "Elsewhere", "2026-12-01T00:00:00Z", "waiting"), repo: "acme/gadget" };
    expect(requestsFor(state([other, task(6, "Here", "2026-12-01T00:00:00Z", "waiting")]), W).map((r) => r.title)).toEqual(["Here"]);
  });

  it("keeps a blocked row and a spec with a slice left; drops a closed row and a spec whose slices are all done", () => {
    const s = state([
      task(1, "Closed", "2026-12-01T00:00:00Z", "done", "done", true),
      task(2, "Blocked", "2026-12-02T00:00:00Z", "blocked"),
      spec(3, "All done", "2026-12-03T00:00:00Z", [[10, "a", "done", "done"], [11, "b", "done", "done"]]),
      spec(4, "One left", "2026-12-04T00:00:00Z", [[12, "c", "done", "done"], [13, "d", "waiting", "next"]]),
    ]);
    expect(requestsFor(s, W).map((r) => r.title)).toEqual(["One left", "Blocked"]);
  });

  it("hides a closed row whatever its nodes say, a closed spec with a slice left included", () => {
    const closedSpec = { ...spec(3, "Closed spec", "2026-12-03T00:00:00Z", [[10, "a", "waiting", "next"]]), closed: true };
    const s = state([task(1, "Closed unmerged", "2026-12-01T00:00:00Z", "waiting", "next", true), closedSpec]);
    expect(requestsFor(s, W)).toEqual([]);
  });

  it("keeps a spec that has no slices yet, as a spec, with its mark and needs you from its own stage", () => {
    const id = `${W}#5`;
    const early = row(W, 5, "Early spec", [
      node(`${id}/request`, "request", "done", 5, "2026-12-01T00:00:00Z"), node(`${id}/spec`, "spec", "done", 5, "2026-12-01T00:00:00Z"),
      node(`${id}/plan`, "plan", "yourTurn", 5, "2026-12-01T00:00:00Z"), node(`${id}/next`, "slice", "next", null, null),
    ]);
    const [item] = requestsFor(state([early]), W);
    expect(item).toMatchObject({ kind: "spec", state: "yourTurn", needsYou: true, slices: [] });
  });

  it("gives a row the mark of its state: a spec the first slice not done, a task its lane", () => {
    const s = state([
      spec(7, "Dark mode", "2026-12-03T00:00:00Z", [[8, "a", "done", "done"], [9, "b", "running", "next"], [10, "c", "blocked", "next"]]),
      task(6, "In review", "2026-12-05T00:00:00Z", "done", "yourTurn"),
    ]);
    const [review, dark] = requestsFor(s, W, true);
    expect(review!.state).toBe("yourTurn");
    expect(dark!.state).toBe("running");
    expect(dark!.slices.map((x) => x.state)).toEqual(["done", "running", "blocked"]);
  });
});

describe("F2.3: finished requests", () => {
  const s = () => state([
    task(1, "Merged task", "2026-12-01T00:00:00Z", "done", "done", true),
    task(2, "Open task", "2026-12-02T00:00:00Z", "waiting"),
    spec(3, "All merged", "2026-12-03T00:00:00Z", [[10, "a", "done", "done"], [11, "b", "done", "done"]]),
    spec(4, "One left", "2026-12-04T00:00:00Z", [[12, "c", "done", "done"], [13, "d", "waiting", "next"]]),
  ]);

  it("hides a finished request and a finished slice by default", () => {
    const list = requestsFor(s(), W);
    expect(list.map((r) => r.title)).toEqual(["One left", "Open task"]);
    expect(list[0]!.slices.map((x) => x.title)).toEqual(["d"]);
  });

  it("lists them all, finished slices included, when Show finished is on, and marks which are finished", () => {
    const list = requestsFor(s(), W, true);
    expect(list.map((r) => [r.title, r.finished])).toEqual([["One left", false], ["All merged", true], ["Open task", false], ["Merged task", true]]);
    expect(list[0]!.slices.map((x) => [x.title, x.finished])).toEqual([["c", true], ["d", false]]);
  });

  it("finishes a slice, and a spec of such slices, by its PR node", () => {
    const lone = spec(5, "Lone", "2026-12-05T00:00:00Z", [[14, "e", "done", "done"]]);
    expect(requestsFor(state([lone]), W)).toEqual([]);
    expect(requestsFor(state([lone]), W, true)[0]!.finished).toBe(true);
  });
});

describe("F2.3: the PR node decides, not the slice's own state", () => {
  it("keeps a slice whose own node is done but whose PR is still in review, and its spec", () => {
    const s = state([spec(6, "In review", "2026-12-06T00:00:00Z", [[15, "f", "done", "yourTurn"]])]);
    const [item] = requestsFor(s, W);
    expect(item).toMatchObject({ finished: false });
    expect(item!.slices.map((x) => [x.title, x.finished])).toEqual([["f", false]]);
  });

  it("finishes a slice whose PR is done though its own node is not", () => {
    const s = state([spec(6, "Merged early", "2026-12-06T00:00:00Z", [[15, "f", "waiting", "done"]])]);
    expect(requestsFor(s, W)).toEqual([]);
  });
});

describe("F2.2: needs you", () => {
  it("is set for a request or slice in yourTurn or blocked, and for a spec when any slice is; a pending or waiting one is not", () => {
    const s = state([
      task(1, "Review", "2026-12-01T00:00:00Z", "done", "yourTurn"),
      task(2, "Stuck", "2026-12-02T00:00:00Z", "blocked"),
      task(3, "Acted on", "2026-12-03T00:00:00Z", "pending"),
      spec(7, "Dark mode", "2026-12-04T00:00:00Z", [[8, "a", "running", "next"], [9, "b", "blocked", "next"]]),
      spec(10, "Calm", "2026-12-05T00:00:00Z", [[11, "c", "running", "next"]]),
    ]);
    const by = Object.fromEntries(requestsFor(s, W).map((r) => [r.title, r]));
    expect(Object.entries(by).map(([t, r]) => [t, r.needsYou])).toEqual([["Calm", false], ["Dark mode", true], ["Acted on", false], ["Stuck", true], ["Review", true]]);
    expect(by["Dark mode"]!.slices.map((x) => x.needsYou)).toEqual([false, true]);
  });
});

describe("F3.1: the current node", () => {
  it("is the first node not done and not next, else the last; a named slice marks its own node", () => {
    const r = spec(7, "Dark mode", "2026-12-03T00:00:00Z", [[8, "a", "done", "done"], [9, "b", "running", "next"]]);
    expect(currentNode(r, null)).toBe(`${W}#7/slice/${W}#9`);
    expect(currentNode(r, `${W}#7/slice/${W}#8`)).toBe(`${W}#7/slice/${W}#8`);
    expect(currentNode(task(1, "t", "2026-12-01T00:00:00Z", "done", "done"), null)).toBe(`${W}#1/issue/merged`);
  });
});
