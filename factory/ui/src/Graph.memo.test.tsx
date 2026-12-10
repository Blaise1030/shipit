// F6.6: with 100 rows on the Graph tab, a state that changes one row re-renders only that row. Rows are
// memoised by row id and fingerprint. A Row lays itself out once per render (layout.ts's `places`), so
// counting `places` calls per row id counts row renders, with no counter in the shipped bundle.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphRow, State } from "../../src/graph.ts";
import { Graph } from "./Graph.tsx";
import { places } from "./layout.ts";

vi.mock("./layout.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("./layout.ts")>();
  return { ...real, places: vi.fn(real.places) };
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

const STATE: State = {
  etag: "e1", lastPollAt: "2026-12-10T12:00:00Z", repos: ["acme/widget"],
  rows: Array.from({ length: 100 }, (_, i) => row(i + 1, `Feature ${i + 1}`)),
};

/** The row ids `places` laid out since the last clear, so the rows that rendered. */
function rendered(): string[] {
  return vi.mocked(places).mock.calls.map(([r]) => r.id);
}

describe("F6.6: only the changed row re-renders", () => {
  it("with 100 rows, a new state that changes one row's fingerprint re-renders that row alone, and shows its change", () => {
    const { rerender } = render(<Graph state={STATE} />);
    expect(rendered()).toHaveLength(100);
    vi.mocked(places).mockClear();

    // As the page gets it: a new State parsed from JSON, so every row is a new object; only #42 changed.
    const next: State = structuredClone({ ...STATE, etag: "e2" });
    next.rows[41] = row(42, "Feature 42, renamed");
    rerender(<Graph state={next} />);

    expect(rendered()).toEqual(["acme/widget#42"]);
    expect(screen.getByText("#42 Feature 42, renamed")).toBeTruthy();
    expect(screen.queryByText("#42 Feature 42")).toBeNull();
  });

  it("a new state with no row changed re-renders no row", () => {
    const { rerender } = render(<Graph state={STATE} />);
    vi.mocked(places).mockClear();
    rerender(<Graph state={structuredClone({ ...STATE, etag: "e3", lastPollAt: "2026-12-10T12:00:05Z" })} />);
    expect(rendered()).toEqual([]);
    expect(screen.getAllByRole("listitem")).toHaveLength(100);
  });
});
