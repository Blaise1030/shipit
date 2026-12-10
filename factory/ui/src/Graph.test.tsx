import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { GraphNode, GraphRow, State } from "../../src/graph.ts";
import { Graph } from "./Graph.tsx";

afterEach(cleanup);

const node = (id: string, kind: GraphNode["kind"], label: string, state: GraphNode["state"], url: string | null): GraphNode =>
  ({ id, kind, label, state, url, issue: null, createdAt: null });

function row(issue: number, title: string, nodes: GraphNode[]): GraphRow {
  return { id: `acme/widget#${issue}`, repo: "acme/widget", issue, title, closed: false, closedAt: null, fingerprint: String(issue), nodes, edges: [] };
}

const STATE: State = {
  etag: "e1", lastPollAt: "2026-12-10T12:00:00Z", repos: ["acme/widget"],
  rows: [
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
  ],
};

describe("F2.3: the Graph tab", () => {
  it("shows each row's nodes left to right with their state; Your turn on a yourTurn node; each node opens its GitHub URL in a new tab", () => {
    render(<Graph state={STATE} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByRole("heading").textContent)).toEqual(["#7 Dark mode", "#8 Export to CSV"]);

    const nodes7 = within(rows[0]!).getAllByTestId("node");
    expect(nodes7.map((n) => n.textContent)).toEqual(["RequestDone", "Question #9Done", "SpecYour turn", "PlanNext"]);
    expect(within(rows[1]!).getAllByTestId("node").map((n) => n.textContent)).toEqual(["RequestRunning", "SpecNext"]);

    const spec = within(rows[0]!).getByRole("link", { name: /Spec/ });
    expect(spec.getAttribute("href")).toBe("https://github.com/acme/widget/issues/7");
    expect(spec.getAttribute("target")).toBe("_blank");
    expect(spec.getAttribute("rel")).toBe("noopener noreferrer");
    expect(spec.getAttribute("data-state")).toBe("yourTurn");
    // A next node has nowhere to go yet: it isn't a link. Each other node links to its own issue.
    expect(within(rows[0]!).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "https://github.com/acme/widget/issues/7", "https://github.com/acme/widget/issues/9", "https://github.com/acme/widget/issues/7",
    ]);
    for (const a of screen.getAllByRole("link")) expect(a.getAttribute("target")).toBe("_blank");
  });

  it("says so when there are no requests", () => {
    render(<Graph state={{ ...STATE, rows: [] }} />);
    expect(screen.getByText("No requests yet.")).toBeTruthy();
  });
});
