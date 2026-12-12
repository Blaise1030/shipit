// F6.6: a request's page re-renders its row only when its fingerprint changes. (The Graph page, with its 100-row list, is gone: a
// page draws one row, so this is the scale that is left.) Rows are
// memoised by row id and fingerprint. Two counts, with no counter in the shipped bundle: a Row lays
// itself out once per render (layout.ts's `places`, called with the row), and each of its nodes renders
// a Badge, so a row that re-renders, by any route, shows up in both.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphRow } from "../../src/graph.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { RequestLoop } from "./Graph.tsx";
import { places } from "./layout.ts";

vi.mock("./layout.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("./layout.ts")>();
  return { ...real, places: vi.fn(real.places) };
});
vi.mock("@/components/ui/badge.tsx", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/ui/badge.tsx")>();
  return { ...real, Badge: vi.fn(real.Badge) };
});

afterEach(cleanup);

function row(issue: number, title: string): GraphRow {
  return {
    id: `acme/widget#${issue}`, repo: "acme/widget", issue, title, closed: false, closedAt: null, fingerprint: `${issue}:${title}`,
    nodes: [
      { id: `${issue}/request`, kind: "request", label: "Request", state: "done", url: `https://github.com/acme/widget/issues/${issue}`, issue, createdAt: null },
      { id: `${issue}/spec`, kind: "spec", label: "Spec", state: "running", url: `https://github.com/acme/widget/issues/${issue}`, issue, createdAt: null },
    ],
    edges: [[`${issue}/request`, `${issue}/spec`]],
  };
}

const ROW = row(42, "Feature 42");

/** The row ids `places` laid out since the last clear, so the rows that rendered. */
function rendered(): string[] {
  return vi.mocked(places).mock.calls.map(([r]) => r.id);
}

/** How many node badges rendered since the last clear: two for this row. */
function badges(): number {
  return vi.mocked(Badge).mock.calls.length;
}

function clear(): void {
  vi.mocked(places).mockClear();
  vi.mocked(Badge).mockClear();
}

describe("F6.6: a refresh re-renders the request's row only when it changed", () => {
  it("a new state that changes the row's fingerprint re-renders it, and shows its change", () => {
    const { rerender } = render(<RequestLoop row={ROW} current={null} />);
    expect(rendered()).toEqual(["acme/widget#42"]);
    expect(badges()).toBe(2);
    clear();
    rerender(<RequestLoop row={structuredClone(row(42, "Feature 42, renamed"))} current={null} />);
    expect(rendered()).toEqual(["acme/widget#42"]);
    expect(badges()).toBe(2);
    expect(screen.getByText("#42 Feature 42, renamed")).toBeTruthy();
  });

  it("a refresh that parses the same row into a new object re-renders nothing", () => {
    const { rerender } = render(<RequestLoop row={ROW} current={null} />);
    clear();
    rerender(<RequestLoop row={structuredClone(ROW)} current={null} />);
    expect(rendered()).toEqual([]);
    expect(badges()).toBe(0);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});
