import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { GraphNode, GraphRow } from "../../src/graph.ts";
import { RequestLoop } from "./Graph.tsx";

afterEach(cleanup);

const node = (id: string, kind: GraphNode["kind"], label: string, state: GraphNode["state"], url: string | null): GraphNode =>
  ({ id, kind, label, state, url, issue: null, createdAt: null });

function row(issue: number, title: string, nodes: GraphNode[]): GraphRow {
  return { id: `acme/widget#${issue}`, repo: "acme/widget", issue, title, closed: false, closedAt: null, fingerprint: String(issue), nodes, edges: [] };
}

const ROWS: GraphRow[] = [
    row(7, "Dark mode", [
      node("a/request", "request", "Request", "done", "https://github.com/acme/widget/issues/7"),
      node("a/q9", "question", "Question #9", "done", "https://github.com/acme/widget/issues/9"),
      node("a/spec", "spec", "Spec", "yourTurn", "https://github.com/acme/widget/issues/7"),
      node("a/next", "plan", "Plan", "next", null),
    ]),
    row(8, "Export to CSV", [
      node("b/request", "request", "Request", "running", "https://github.com/acme/widget/issues/8"),
      node("b/next", "spec", "Spec", "next", null),
    ]),
];

/** A request's loop, as its page draws it. */
const loop = (r: GraphRow, current: string | null = null) => render(<RequestLoop row={r} current={current} />);

describe("F2.3: a request's loop", () => {
  it("shows the row's nodes left to right with their state; Your turn on a yourTurn node; each node opens its GitHub URL in a new tab", () => {
    loop(ROWS[0]!);
    expect(screen.getByRole("heading").textContent).toBe("#7 Dark mode");
    expect(screen.getAllByTestId("node").map((n) => n.textContent)).toEqual(["RequestDone", "Question #9Done", "SpecYour turn", "PlanNext"]);

    const spec = screen.getByRole("link", { name: /Spec/ });
    expect(spec.getAttribute("href")).toBe("https://github.com/acme/widget/issues/7");
    expect(spec.getAttribute("target")).toBe("_blank");
    expect(spec.getAttribute("rel")).toBe("noopener noreferrer");
    expect(spec.getAttribute("data-state")).toBe("yourTurn");
    // A next node has nowhere to go yet: it isn't a link. Each other node links to its own issue.
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "https://github.com/acme/widget/issues/7", "https://github.com/acme/widget/issues/9", "https://github.com/acme/widget/issues/7",
    ]);
    for (const a of screen.getAllByRole("link")) expect(a.getAttribute("target")).toBe("_blank");
    cleanup();
    loop(ROWS[1]!);
    expect(screen.getAllByTestId("node").map((n) => n.textContent)).toEqual(["RequestRunning", "SpecNext"]);
  });

  it("marks the current node, and a finished request as Finished", () => {
    loop({ ...ROWS[0]!, closed: true }, "a/spec");
    expect(screen.getAllByTestId("node").filter((n) => n.getAttribute("data-current") === "true").map((n) => n.getAttribute("data-label"))).toEqual(["Spec"]);
    expect(screen.getByText("Finished")).toBeTruthy();
  });
});

const tracking: GraphRow = {
  id: "acme/widget#10", repo: "acme/widget", issue: 10, title: "Themes", closed: false, closedAt: null, fingerprint: "t",
  nodes: [
    node("r", "request", "Request", "done", "https://github.com/acme/widget/issues/10"),
    node("q1", "question", "Question #14", "done", "https://github.com/acme/widget/issues/14"),
    node("q2", "question", "Question #15", "done", "https://github.com/acme/widget/issues/15"),
    node("s", "spec", "Spec", "done", "https://github.com/acme/widget/issues/10"),
    node("p", "plan", "Plan", "done", "https://github.com/acme/widget/issues/10"),
    node("s11", "slice", "Slice #11", "done", "https://github.com/acme/widget/issues/11"),
    node("s11/pr", "pr", "PR #41", "done", "https://github.com/acme/widget/pull/41"),
    node("s11/m", "merged", "Merged", "done", "https://github.com/acme/widget/pull/41"),
    node("s12", "slice", "Slice #12", "blocked", "https://github.com/acme/widget/issues/12"),
    node("s12/pr", "pr", "PR", "next", null),
  ],
  edges: [["r", "q1"], ["q1", "q2"], ["q2", "s"], ["s", "p"], ["p", "s11"], ["s11", "s11/pr"], ["s11/pr", "s11/m"], ["p", "s12"], ["s12", "s12/pr"]],
};

describe("F2.6: fixed columns, slice lanes under the plan, and an SVG line per edge", () => {
  it("places each node in its kind's column, questions and slice lanes stacked, and draws each edge", () => {
    const issueRow: GraphRow = {
      ...row(20, "Fix login", [node("i", "issue", "Issue #20", "running", "https://github.com/acme/widget/issues/20"), node("i/pr", "pr", "PR", "next", null)]),
      edges: [["i", "i/pr"]],
    };
    loop(tracking);
    // The column headings, left to right.
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Request", "Questions", "Spec", "Plan", "Slices", "PRs", "Merged"]);
    const r10 = screen.getByRole("listitem");
    const at = (r: HTMLElement) => within(r).getAllByTestId("node").map((n) => `${n.getAttribute("data-label")}@${n.style.gridColumnStart},${n.style.gridRowStart}`);
    expect(at(r10)).toEqual([
      "Request@1,1", "Question #14@2,1", "Question #15@2,2", "Spec@3,1", "Plan@4,1",
      "Slice #11@5,1", "PR #41@6,1", "Merged@7,1",
      "Slice #12@5,2", "PR@6,2",
    ]);

    const paths = r10.querySelectorAll("svg [data-edge]");
    expect([...paths].map((p) => p.getAttribute("data-edge"))).toEqual(tracking.edges.map(([a, b]) => `${a}->${b}`));
    // Columns 136 px wide with 28 px between, rows 60 px high with 12 px between: plan's right middle
    // (3 × 164 + 136, 30) to slice #12's left middle (4 × 164, 72 + 30), turning halfway through the gap.
    expect(r10.querySelector('[data-edge="p->s12"]')!.getAttribute("d")).toBe("M628 30 H642 V102 H656");
    // In one column, a line runs from the bottom of one node to the top of the next.
    expect(r10.querySelector('[data-edge="q1->q2"]')!.getAttribute("d")).toBe("M232 60 V72");
    // An issue row's issue sits in the slices column, so every PR shares one column.
    cleanup();
    loop(issueRow);
    const r20 = screen.getByRole("listitem");
    expect(at(r20)).toEqual(["Issue #20@5,1", "PR@6,1"]);
    expect(r20.querySelectorAll("svg [data-edge]")).toHaveLength(1);
  });
});

describe("F2.5: a waiting node's wait on hover", () => {
  it("shows the wait text exactly while the pointer or focus is on the node, and nothing on other nodes", () => {
    const waiting = { ...node("w", "spec", "Spec", "waiting", "https://github.com/acme/widget/issues/30"), wait: "waits for questions #31" };
    loop(row(30, "Import", [node("r", "request", "Request", "done", "https://github.com/acme/widget/issues/30"), waiting]));
    expect(screen.queryByRole("tooltip")).toBeNull();
    const spec = screen.getByRole("link", { name: /Spec/ });
    fireEvent.mouseEnter(spec);
    expect(screen.getByRole("tooltip").textContent).toBe("waits for questions #31");
    expect(spec.getAttribute("aria-describedby")).toBe(screen.getByRole("tooltip").id);
    fireEvent.mouseLeave(spec);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(spec);
    expect(screen.getByRole("tooltip").textContent).toBe("waits for questions #31");
    fireEvent.blur(spec);
    fireEvent.mouseEnter(screen.getByRole("link", { name: /Request/ }));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
