import { describe, expect, it } from "vitest";
import { buildState, type GraphRow } from "./graph.ts";
import type { CollectedRepo } from "./status.ts";

const NOW = new Date("2026-12-10T12:00:00Z");
const w = "acme/widget";

/** One repo's collected requests, as repoStatus hands them over. */
function repo(requests: CollectedRepo["requests"]): CollectedRepo {
  return { github: w, requests };
}

/** Each node as `kind:state`, in lane order: what F2.1 is about. */
const lane = (row: GraphRow) => row.nodes.map((n) => `${n.kind}:${n.state}`);

describe("buildState", () => {
  it("F2.1: a request row's feature lane is request, each question, then spec and plan as far as they exist, plus one next node", () => {
    const state = buildState([repo([
      { number: 1, title: "Export", createdAt: "2026-12-01T00:00:00Z", stage: "request", wait: "running", questions: [] },
      // A question the request stage raised, closed and answered, and one the spec raised, still open.
      { number: 2, title: "Dark mode", createdAt: "2026-12-02T00:00:00Z", stage: "spec", wait: "waits for questions #9", questions: [
        { repo: w, number: 8, open: false, answered: true },
        { repo: w, number: 9, open: true, answered: false },
      ] },
      { number: 3, title: "Search", createdAt: "2026-12-03T00:00:00Z", stage: "plan", wait: "waits for your approval (plan)", questions: [] },
      { number: 4, title: "Sync", createdAt: "2026-12-04T00:00:00Z", stage: "spec", wait: "blocked", questions: [] },
      { number: 5, title: "Themes", createdAt: "2026-12-05T00:00:00Z", stage: "tracking", wait: "waits for slices #12 (2 of 3 closed)", questions: [] },
      { number: 6, title: "Import", createdAt: "2026-12-06T00:00:00Z", stage: "request", wait: "waits for a free slot", questions: [
        { repo: w, number: 10, open: true, answered: true },
      ] },
    ])], null, NOW);

    expect(state.repos).toEqual([w]);
    expect(state.lastPollAt).toBe(NOW.toISOString());
    expect(state.rows.map((r) => [r.id, r.issue, r.title, r.closed])).toEqual([
      [`${w}#1`, 1, "Export", false], [`${w}#2`, 2, "Dark mode", false], [`${w}#3`, 3, "Search", false],
      [`${w}#4`, 4, "Sync", false], [`${w}#5`, 5, "Themes", false], [`${w}#6`, 6, "Import", false],
    ]);
    const [r1, r2, r3, r4, r5, r6] = state.rows as [GraphRow, GraphRow, GraphRow, GraphRow, GraphRow, GraphRow];
    expect(lane(r1)).toEqual(["request:running", "spec:next"]);
    expect(lane(r2)).toEqual(["request:done", "question:done", "question:yourTurn", "spec:waiting", "plan:next"]);
    expect(lane(r3)).toEqual(["request:done", "spec:done", "plan:yourTurn", "slice:next"]);
    expect(lane(r4)).toEqual(["request:done", "spec:blocked", "plan:next"]);
    expect(lane(r5)).toEqual(["request:done", "spec:done", "plan:done", "slice:next"]);
    // A question the request stage raised sits in the questions column, after the request node.
    expect(lane(r6)).toEqual(["request:waiting", "question:waiting", "spec:next"]);

    // A waiting node carries waitOf's text; every node but next links to its issue on GitHub.
    expect(r2.nodes[3]).toMatchObject({ id: `${w}#2/spec`, label: "Spec", wait: "waits for questions #9", issue: 2, url: `https://github.com/${w}/issues/2`, createdAt: "2026-12-02T00:00:00Z" });
    expect(r2.nodes[2]).toMatchObject({ label: "Question #9", issue: 9, url: `https://github.com/${w}/issues/9` });
    expect(r2.nodes[4]).toMatchObject({ label: "Plan", url: null, issue: null });
    // Edges join each node to the next, left to right.
    expect(r1.edges).toEqual([[`${w}#1/request`, `${w}#1/next`]]);
    expect(r2.edges).toHaveLength(4);
  });

  it("gives the state an etag that changes with its content, and each row a fingerprint that changes with the row", () => {
    const one = (wait: string) => buildState([repo([{ number: 1, title: "Export", createdAt: "2026-12-01T00:00:00Z", stage: "request", wait, questions: [] }])], null, NOW);
    const a = one("running");
    expect(a.etag).toMatch(/^[0-9a-f]{16,}$/);
    expect(one("running")).toEqual(a);
    const b = one("blocked");
    expect(b.etag).not.toBe(a.etag);
    expect(b.rows[0]!.fingerprint).not.toBe(a.rows[0]!.fingerprint);
  });
});
