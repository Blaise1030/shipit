// Slice 3 (#77): a tracking feature fans out into one lane per slice, each to its PR; issue rows;
// fixed columns with SVG lines; the repo filter; a waiting node's wait text on hover; F6.4's gh budget.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { createHarness, sdlcFiles, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

/** The status file's lastPollAt: it changes once each poll has finished (status is a poll's last step). */
function lastPoll(): string | null {
  const file = join(h.home, ".shipit", "status.json");
  if (!existsSync(file)) return null;
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as { lastPollAt: string | null }).lastPollAt;
  } catch {
    return null; // mid-rename
  }
}

/** Each node in `row` as `label:state`, in DOM order. */
async function nodes(row: Locator): Promise<string[]> {
  return row.getByTestId("node").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-label")}:${e.getAttribute("data-state")}`));
}

async function x(l: Locator): Promise<number> {
  return (await l.boundingBox())!.x;
}
async function y(l: Locator): Promise<number> {
  return (await l.boundingBox())!.y;
}

test("the Graph shows a tracking feature's slice lanes and an issue row in fixed columns, is scoped to a repo from the sidebar, and shows a wait on hover", async ({ page }) => {
  const w = "acme/widget";
  const g = "acme/gadget";
  const gadget = h.addRepo("gadget", sdlcFiles());
  h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n  - github: ${g}\n    path: ${gadget}\n`);
  h.setIssues([
    { repo: w, number: 10, title: "Themes", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:tracking"] },
    { repo: w, number: 11, title: "Theme tokens", createdAt: "2026-12-02T00:00:00Z", labels: [], parent: 10, state: "CLOSED", prs: [{ url: `https://github.com/${w}/pull/41`, state: "MERGED" }] },
    { repo: w, number: 12, title: "Theme picker", createdAt: "2026-12-02T00:00:01Z", labels: ["factory:in-review"], parent: 10, prs: [{ url: `https://github.com/${w}/pull/42`, state: "OPEN" }] },
    { repo: w, number: 13, title: "Theme sync", createdAt: "2026-12-02T00:00:02Z", labels: ["factory:blocked"], parent: 10 },
    // A spec held by its open question: its spec node waits, with waitOf's text.
    { repo: w, number: 30, title: "Import", createdAt: "2026-12-03T00:00:00Z", labels: ["factory:spec"] },
    { repo: w, number: 31, title: "Which formats?", createdAt: "2026-12-03T00:00:01Z", labels: ["factory:question"], parent: 30 },
    { repo: g, number: 20, title: "Fix login", createdAt: "2026-12-04T00:00:00Z", labels: ["factory:ready"] },
  ]);
  // #20 is claimed and its run holds, so it shows running.
  const release = join(h.root, "release");
  h.setClaude({ result: "BLOCKED: held", holdUntil: release });

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    await page.goto(url);
    await openFlow(page, { flow: "Graph" }, { timeout: 15_000 });
    const graph = page.getByRole("region", { name: "Graph", exact: true });
    const row10 = graph.getByRole("listitem").filter({ hasText: "#10 Themes" });
    const row20 = graph.getByRole("listitem").filter({ hasText: "#20 Fix login" });
    const row30 = graph.getByRole("listitem").filter({ hasText: "#30 Import" });

    // F2.1a: three slice lanes under the plan node, oldest slice first.
    await expect.poll(() => nodes(row10), { timeout: 30_000 }).toEqual([
      "Request:done", "Spec:done", "Plan:done",
      // A slice closed before the factory started: its PR isn't read (F6.4 reads open slices only), so it has no number.
      "Slice #11:done", "PR:done", "Merged:done",
      "Slice #12:done", "PR #42:yourTurn", "Merged:next",
      "Slice #13:blocked", "PR:next",
    ]);
    // F2.2: an issue row is issue → PR → merged, here running with its PR next.
    await expect.poll(() => nodes(row20), { timeout: 15_000 }).toEqual(["Issue #20:running", "PR:next"]);

    // F2.6: fixed columns. Each slice sits right of the plan, its lanes stacked under one another;
    // every PR node, in a slice lane or an issue row, is in the same column.
    const node = (row: Locator, label: string) => row.locator(`[data-testid=node][data-label="${label}"]`);
    const plan = node(row10, "Plan");
    const slices = ["Slice #11", "Slice #12", "Slice #13"].map((l) => node(row10, l));
    for (const s of slices) expect(await x(s)).toBeGreaterThan(await x(plan));
    expect(new Set(await Promise.all(slices.map(x))).size).toBe(1);
    const ys = await Promise.all(slices.map(y));
    expect(ys[0]).toBeLessThan(ys[1]!);
    expect(ys[1]).toBeLessThan(ys[2]!);
    expect(await x(node(row10, "PR").first())).toBe(await x(node(row20, "PR")));
    expect(await x(node(row10, "PR #42"))).toBe(await x(node(row20, "PR")));
    // A question doesn't push the spec and plan right: they line up across rows.
    expect(await x(node(row10, "Spec"))).toBe(await x(node(row30, "Spec")));
    expect(await x(node(row10, "Plan"))).toBeGreaterThan(await x(node(row30, "Spec")));
    expect(await x(node(row20, "Issue #20"))).toBe(await x(slices[0]!));
    // One SVG line per edge: request→spec→plan, plan→each slice, and each lane's links.
    await expect(row10.locator("svg [data-edge]")).toHaveCount(2 + 3 + 2 + 2 + 1);
    // Each line starts on its source node's right edge and ends on its target's left edge, as laid out.
    const ends = (edge: string) => row10.locator(`svg [data-edge$="${edge}"]`).evaluate((p: SVGPathElement) => {
      const svg = p.ownerSVGElement!.getBoundingClientRect();
      const a = p.getPointAtLength(0);
      const b = p.getPointAtLength(p.getTotalLength());
      return { x1: svg.x + a.x, y1: svg.y + a.y, x2: svg.x + b.x, y2: svg.y + b.y };
    });
    for (const [from, to, edge] of [["Plan", "Slice #13", "#13"], ["Slice #12", "PR #42", "#12/pr"]] as const) {
      const line = await ends(edge);
      const a = (await node(row10, from).boundingBox())!;
      const b = (await node(row10, to).boundingBox())!;
      expect(Math.abs(line.x1 - (a.x + a.width))).toBeLessThan(2);
      expect(Math.abs(line.y1 - (a.y + a.height / 2))).toBeLessThan(2);
      expect(Math.abs(line.x2 - b.x)).toBeLessThan(2);
      expect(Math.abs(line.y2 - (b.y + b.height / 2))).toBeLessThan(2);
    }

    // F2.5: hovering a waiting node shows its wait text exactly as `shipit-factory status` prints it.
    const status = await h.run(["status"]);
    expect(status.stdout).toContain("#30 Import (spec): waits for questions #31");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await node(row30, "Spec").hover();
    await expect(page.getByRole("tooltip")).toHaveText("waits for questions #31");

    // F2.4, sidebar F2.1: Graph under a repo shows only that repo's rows; there is no repo dropdown.
    await expect(graph.getByRole("listitem")).toHaveCount(3);
    await expect(graph.getByLabel("Repo")).toHaveCount(0);
    const widgetGraph = await openFlow(page, { repo: w, flow: "Graph" });
    await expect(widgetGraph.getByRole("listitem")).toHaveCount(2);
    await expect(widgetGraph.getByRole("listitem").filter({ hasText: "#20 Fix login" })).toHaveCount(0);
    const gadgetGraph = await openFlow(page, { repo: g, flow: "Graph" });
    await expect(gadgetGraph.getByRole("listitem").filter({ hasText: "#10 Themes" })).toHaveCount(0);
    await expect(gadgetGraph.getByRole("listitem").filter({ hasText: "#20 Fix login" })).toHaveCount(1);
    await expect(gadgetGraph.getByRole("listitem")).toHaveCount(1);

    // F6.4: over one whole poll, the graph's linked-PR reads are one per open slice (#12, #13) and
    // per issue row in review (none), on top of cleanup's one for each in-review issue (#12). The
    // sub-issue lists are what the poll reads anyway: unblock and the status step each list
    // tracking #10's once; the status step lists #30's once (its questions).
    const at = async () => {
      const before = lastPoll();
      await expect.poll(lastPoll, { timeout: 10_000 }).not.toBe(before);
      return h.calls("gh").length;
    };
    const from = await at();
    const to = await at();
    const calls = h.calls("gh").slice(from, to).map((c) => c.argv);
    const graphql = calls.filter((a) => a[0] === "api" && a[1] === "graphql").map((a) => a.find((v) => v.startsWith("number="))).sort();
    expect(graphql).toEqual(["number=12", "number=12", "number=13"]);
    const subLists = calls.filter((a) => a[0] === "api" && /\/sub_issues/.test(a[1]!) && !a.includes("POST")).map((a) => /issues\/(\d+)\/sub_issues/.exec(a[1]!)![1]).sort();
    expect(subLists).toEqual(["10", "10", "30"]);
  } finally {
    writeFileSync(release, "");
    await factory.stop();
  }
});

test("Show finished brings back a row that closed while the factory ran", async ({ page }) => {
  const w = "acme/widget";
  h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  h.setIssues([
    { repo: w, number: 8, title: "Export to CSV", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:in-review"], prs: [{ url: `https://github.com/${w}/pull/9`, state: "OPEN" }] },
  ]);
  const factory = h.start(["start"], { timeoutMs: 60_000 });
  try {
    await page.goto(await factory.ui);
    await openFlow(page, { flow: "Graph" }, { timeout: 15_000 });
    const graph = page.getByRole("region", { name: "Graph", exact: true });
    const row8 = graph.getByRole("listitem").filter({ hasText: "#8 Export to CSV" });
    await expect.poll(() => nodes(row8), { timeout: 30_000 }).toEqual(["Issue #8:done", "PR #9:yourTurn", "Merged:next"]);

    // The PR merges and the issue closes: cleanup takes it out of review, and the row closes.
    h.setIssues([{ repo: w, number: 8, title: "Export to CSV", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:in-review"], state: "CLOSED", prs: [{ url: `https://github.com/${w}/pull/9`, state: "MERGED" }] }]);
    await expect(row8).toHaveCount(0, { timeout: 15_000 });
    await graph.getByLabel("Show finished").check();
    await expect(row8).toHaveCount(1);
    await expect(row8).toContainText("Finished");
    // A finished row no longer asks for the owner: its PR is done, not Your turn.
    expect(await nodes(row8)).toEqual(["Issue #8:done", "PR #9:done", "Merged:next"]);
  } finally {
    await factory.stop();
  }
});
