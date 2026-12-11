import { describe, expect, it } from "vitest";
import { buildState, withPending, type GraphRow } from "./graph.ts";
import type { CollectedRepo, CollectedWork } from "./status.ts";

const NOW = new Date("2026-12-10T12:00:00Z");
const w = "acme/widget";

/** One repo's collected requests, as repoStatus hands them over. */
function repo(requests: CollectedRepo["requests"]): CollectedRepo {
  return { github: w, requests, issues: [] };
}

/** Each node as `kind:state`, in lane order: what F2.1 is about. */
const lane = (row: GraphRow) => row.nodes.map((n) => `${n.kind}:${n.state}`);
/** Each edge as `label→label`. */
const edges = (row: GraphRow) => row.edges.map(([a, b]) => `${row.nodes.find((n) => n.id === a)!.label}→${row.nodes.find((n) => n.id === b)!.label}`);

const work = (number: number, state: CollectedWork["state"], over: Partial<CollectedWork> = {}): CollectedWork =>
  ({ repo: w, number, title: `Work ${number}`, createdAt: `2026-12-0${number % 9 + 1}T00:00:00Z`, state, pr: null, ...over });
const tracking = (slices: CollectedWork[]): CollectedRepo["requests"][number] =>
  ({ number: 10, title: "Themes", createdAt: "2026-12-01T00:00:00Z", stage: "tracking", wait: "waits for slices #12, #13 (1 of 3 closed)", questions: [], slices });

describe("buildState", () => {
  it("F2.1: a request row's feature lane is request, each question, then spec and plan as far as they exist, plus one next node", () => {
    const state = buildState([repo([
      { number: 1, title: "Export", createdAt: "2026-12-01T00:00:00Z", stage: "request", wait: "running", questions: [], slices: [] },
      // A question the request stage raised, closed and answered, and one the spec raised, still open.
      { number: 2, title: "Dark mode", createdAt: "2026-12-02T00:00:00Z", stage: "spec", wait: "waits for questions #9", questions: [
        { repo: w, number: 8, open: false, answered: true },
        { repo: w, number: 9, open: true, answered: false },
      ], slices: [] },
      { number: 3, title: "Search", createdAt: "2026-12-03T00:00:00Z", stage: "plan", wait: "waits for your approval (plan)", questions: [], slices: [] },
      { number: 4, title: "Sync", createdAt: "2026-12-04T00:00:00Z", stage: "spec", wait: "blocked", questions: [], slices: [] },
      { number: 5, title: "Themes", createdAt: "2026-12-05T00:00:00Z", stage: "tracking", wait: "waits for slices #12 (2 of 3 closed)", questions: [], slices: [] },
      { number: 6, title: "Import", createdAt: "2026-12-06T00:00:00Z", stage: "request", wait: "waits for a free slot", questions: [
        { repo: w, number: 10, open: true, answered: true },
      ], slices: [] },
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
    const one = (wait: string) => buildState([repo([{ number: 1, title: "Export", createdAt: "2026-12-01T00:00:00Z", stage: "request", wait, questions: [], slices: [] }])], null, NOW);
    const a = one("running");
    expect(a.etag).toMatch(/^[0-9a-f]{16,}$/);
    expect(one("running")).toEqual(a);
    const b = one("blocked");
    expect(b.etag).not.toBe(a.etag);
    expect(b.rows[0]!.fingerprint).not.toBe(a.rows[0]!.fingerprint);
  });

  it("F2.1a: a tracking row has one slice lane per slice under the plan node, oldest first, each slice → PR → merged up to one next node", () => {
    const state = buildState([repo([tracking([
      work(13, "blocked", { createdAt: "2026-12-03T00:00:00Z" }),
      work(11, "closed", { createdAt: "2026-12-01T00:00:00Z" }),
      work(12, "inReview", { createdAt: "2026-12-02T00:00:00Z", pr: { url: `https://github.com/${w}/pull/42`, state: "OPEN" } }),
    ])])], null, NOW);
    const [row] = state.rows as [GraphRow];
    expect(lane(row)).toEqual([
      "request:done", "spec:done", "plan:done",
      "slice:done", "pr:done", "merged:done",
      "slice:done", "pr:yourTurn", "merged:next",
      "slice:blocked", "pr:next",
    ]);
    expect(edges(row)).toEqual([
      "Request→Spec", "Spec→Plan",
      "Plan→Slice #11", "Slice #11→PR", "PR→Merged",
      "Plan→Slice #12", "Slice #12→PR #42", "PR #42→Merged",
      "Plan→Slice #13", "Slice #13→PR",
    ]);
    // Each slice links to its issue; the PR in review links to the PR, for its slice; next nodes link nowhere.
    const by = (label: string) => row.nodes.filter((n) => n.label === label);
    expect(by("Slice #13")[0]).toMatchObject({ kind: "slice", url: `https://github.com/${w}/issues/13`, issue: 13, createdAt: "2026-12-03T00:00:00Z" });
    expect(by("PR #42")[0]).toMatchObject({ url: `https://github.com/${w}/pull/42`, issue: 12 });
    expect(row.nodes.filter((n) => n.state === "next").map((n) => n.url)).toEqual([null, null]);
    // Node ids are unique within the row.
    expect(new Set(row.nodes.map((n) => n.id)).size).toBe(row.nodes.length);
  });

  it("F5.3a: each slice node carries its issue's title, and no other node has one", () => {
    const state = buildState([repo([tracking([work(11, "closed", { title: "Add the toggle" }), work(12, "waiting", { title: "Persist the choice" })])])], null, NOW);
    const [row] = state.rows as [GraphRow];
    expect(row.nodes.filter((n) => n.kind === "slice").map((n) => n.title)).toEqual(["Add the toggle", "Persist the choice"]);
    expect(row.nodes.filter((n) => n.kind !== "slice").some((n) => "title" in n)).toBe(false);
  });

  it("F2.1a: a slice that closed keeps the PR link the last poll read for it, without reading it again", () => {
    const pr = { url: `https://github.com/${w}/pull/41`, state: "OPEN" as const };
    const before = buildState([repo([tracking([work(11, "inReview", { pr })])])], null, NOW);
    const after = buildState([repo([tracking([work(11, "closed")])])], before, NOW);
    expect(lane(after.rows[0]!)).toEqual(["request:done", "spec:done", "plan:done", "slice:done", "pr:done", "merged:done"]);
    expect(after.rows[0]!.nodes.slice(4).map((n) => [n.label, n.url])).toEqual([["PR #41", pr.url], ["Merged", pr.url]]);
  });

  it("F2.2: an issue row's nodes are issue → PR → merged, up to one next node, among the requests oldest first", () => {
    const state = buildState([{
      github: w,
      requests: [{ number: 5, title: "Export", createdAt: "2026-12-05T00:00:00Z", stage: "request", wait: "running", questions: [], slices: [] }],
      issues: [
        work(20, "waiting", { createdAt: "2026-12-06T00:00:00Z", wait: "waits for a free slot" }),
        work(21, "running", { createdAt: "2026-12-04T00:00:00Z" }),
        work(22, "inReview", { createdAt: "2026-12-07T00:00:00Z", pr: { url: `https://github.com/${w}/pull/9`, state: "OPEN" } }),
        work(23, "blocked", { createdAt: "2026-12-08T00:00:00Z" }),
        // Its PR merged; cleanup hasn't taken it out of review yet.
        work(24, "inReview", { createdAt: "2026-12-09T00:00:00Z", pr: { url: `https://github.com/${w}/pull/8`, state: "MERGED" } }),
      ],
    }], null, NOW);
    expect(state.rows.map((r) => [r.id, r.issue, r.title])).toEqual([
      [`${w}#21`, 21, "Work 21"], [`${w}#5`, 5, "Export"], [`${w}#20`, 20, "Work 20"], [`${w}#22`, 22, "Work 22"], [`${w}#23`, 23, "Work 23"], [`${w}#24`, 24, "Work 24"],
    ]);
    const [r21, , r20, r22, r23, r24] = state.rows as GraphRow[];
    expect(lane(r21!)).toEqual(["issue:running", "pr:next"]);
    expect(lane(r20!)).toEqual(["issue:waiting", "pr:next"]);
    expect(r20!.nodes[0]).toMatchObject({ label: "Issue #20", wait: "waits for a free slot", url: `https://github.com/${w}/issues/20`, issue: 20 });
    expect(lane(r22!)).toEqual(["issue:done", "pr:yourTurn", "merged:next"]);
    expect(r22!.nodes[1]).toMatchObject({ label: "PR #9", url: `https://github.com/${w}/pull/9`, issue: 22 });
    expect(edges(r22!)).toEqual(["Issue #22→PR #9", "PR #9→Merged"]);
    expect(lane(r23!)).toEqual(["issue:blocked", "pr:next"]);
    expect(lane(r24!)).toEqual(["issue:done", "pr:done", "merged:done"]);
  });

  it("F2.4: a row that is gone from a poll stays in its place, marked closed when first missed, until it shows again", () => {
    const first = buildState([{ github: w, requests: [], issues: [work(20, "running"), work(21, "waiting", { wait: "waits for a free slot" })] }], null, new Date("2026-12-10T12:00:00Z"));
    const second = buildState([{ github: w, requests: [], issues: [work(21, "running")] }], first, new Date("2026-12-10T12:01:00Z"));
    expect(second.rows.map((r) => [r.issue, r.closed, r.closedAt])).toEqual([[20, true, "2026-12-10T12:01:00.000Z"], [21, false, null]]);
    // The closed row keeps its nodes, but nothing on it runs, waits or waits for the owner any more.
    expect(lane(second.rows[0]!)).toEqual(["issue:done", "pr:next"]);
    const third = buildState([{ github: w, requests: [], issues: [] }], second, new Date("2026-12-10T12:02:00Z"));
    expect(third.rows.map((r) => [r.issue, r.closed, r.closedAt])).toEqual([[20, true, "2026-12-10T12:01:00.000Z"], [21, true, "2026-12-10T12:02:00.000Z"]]);
    const back = buildState([{ github: w, requests: [], issues: [work(20, "waiting", { wait: "waits for a free slot" })] }], third, new Date("2026-12-10T12:03:00Z"));
    expect(back.rows.map((r) => [r.issue, r.closed])).toEqual([[20, false], [21, true]]);
  });

  it("F2.4: a closed row's your-turn, running, blocked and waiting nodes become done, so it no longer asks for the owner", () => {
    const pr = { url: `https://github.com/${w}/pull/9`, state: "OPEN" as const };
    const first = buildState([{ github: w, requests: [], issues: [work(22, "inReview", { pr }), work(23, "blocked"), work(24, "waiting", { wait: "waits for a free slot" })] }], null, NOW);
    const second = buildState([{ github: w, requests: [], issues: [] }], first, NOW);
    expect(second.rows.map((r) => [r.issue, r.closed, lane(r)])).toEqual([
      [22, true, ["issue:done", "pr:done", "merged:next"]],
      [23, true, ["issue:done", "pr:next"]],
      [24, true, ["issue:done", "pr:next"]],
    ]);
    expect(second.rows.flatMap((r) => r.nodes).filter((n) => n.wait !== undefined)).toEqual([]);
    // The PR link it last read stays.
    expect(second.rows[0]!.nodes[1]!.url).toBe(pr.url);
  });

  it("F2.4: an issue row whose issue became a slice is dropped, not shown as finished", () => {
    const first = buildState([{ github: w, requests: [tracking([])], issues: [work(12, "waiting", { wait: "waits for a free slot" })] }], null, NOW);
    const second = buildState([{ github: w, requests: [tracking([work(12, "waiting", { wait: "waits for a free slot" })])], issues: [] }], first, NOW);
    expect(second.rows.map((r) => [r.id, r.closed])).toEqual([[`${w}#10`, false]]);
  });

  it("F3.4: each blocked node's retry follows retryHow: a stage removes blocked; a ready issue or slice adds ready; no other node has one", () => {
    const state = buildState([{
      github: w,
      requests: [
        { number: 4, title: "Sync", createdAt: "2026-12-04T00:00:00Z", stage: "spec", wait: "blocked", questions: [], slices: [] },
        { number: 5, title: "Search", createdAt: "2026-12-05T00:00:00Z", stage: "request", wait: "blocked", questions: [], slices: [] },
        tracking([work(13, "blocked")]),
      ],
      issues: [work(31, "blocked"), work(32, "running")],
    }], null, NOW);
    const retries = state.rows.flatMap((r) => r.nodes.filter((n) => n.retry !== undefined || n.state === "blocked").map((n) => `${n.label}:${n.retry}`));
    expect(retries).toEqual(["Slice #13:addReady", "Spec:removeBlocked", "Request:removeBlocked", "Issue #31:addReady"]);
  });
});

describe("withPending", () => {
  it("F3.10: marks only the acted-on issue's nodes, matching a slice by its own repo, not its row's", () => {
    const g = "acme/gadget";
    // #10 in widget tracks slice gadget#4, blocked; widget#4 is an issue row, blocked too.
    const state = buildState([{ github: w, requests: [tracking([work(4, "blocked", { repo: g })])], issues: [work(4, "blocked")] }], null, NOW);
    const pendingIn = (s: typeof state) => s.rows.flatMap((r) => r.nodes.filter((n) => n.state === "pending").map((n) => `${r.id} ${n.label}`));

    expect(pendingIn(withPending(state, g, 4, "retry"))).toEqual([`${w}#10 Slice #4`]);
    expect(pendingIn(withPending(state, w, 4, "retry"))).toEqual([`${w}#4 Issue #4`]);
  });
});
