// Slice 3 (#77), moved to the request page (requests-sidebar F3.1, F2.3): a tracking feature fans out into one lane per slice, each to
// its PR; issue rows; fixed columns with SVG lines; a waiting node's wait text on hover; F6.4's gh budget; finished requests are
// hidden from the sidebar until Show finished.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import { openRequest } from "./openRequest.ts";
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

test("a request's page shows a tracking feature's slice lanes and an issue row in fixed columns, and a wait on hover", async ({ page }) => {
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
    const row10 = await openRequest(page, { repo: w, title: "Themes" }, { timeout: 15_000 });

    // F2.1a: three slice lanes under the plan node, oldest slice first.
    await expect.poll(() => nodes(row10), { timeout: 30_000 }).toEqual([
      "Request:done", "Spec:done", "Plan:done",
      // A slice closed before the factory started: its PR isn't read (F6.4 reads open slices only), so it has no number.
      "Slice #11:done", "PR:done", "Merged:done",
      "Slice #12:done", "PR #42:yourTurn", "Merged:next",
      "Slice #13:blocked", "PR:next",
    ]);
    // F2.2: an issue row is issue → PR → merged, here running with its PR next.
    const node = (row: Locator, label: string) => row.locator(`[data-testid=node][data-label="${label}"]`);
    const slices = ["Slice #11", "Slice #12", "Slice #13"].map((l) => node(row10, l));
    const plan = node(row10, "Plan");
    const at10 = { pr: await x(node(row10, "PR").first()), pr42: await x(node(row10, "PR #42")), spec: await x(node(row10, "Spec")), plan: await x(plan), slice: await x(slices[0]!) };
    const row20 = await openRequest(page, { repo: g, title: "Fix login" });
    await expect.poll(() => nodes(row20), { timeout: 15_000 }).toEqual(["Issue #20:running", "PR:next"]);
    const at20 = { pr: await x(node(row20, "PR")), issue: await x(node(row20, "Issue #20")) };
    const row30 = await openRequest(page, { repo: w, title: "Import" });
    await expect.poll(() => nodes(row30), { timeout: 15_000 }).toContain("Spec:waiting");
    const at30 = { spec: await x(node(row30, "Spec")) };
    await openRequest(page, { repo: w, title: "Themes" });

    // F2.6: fixed columns. Each slice sits right of the plan, its lanes stacked under one another;
    // every PR node, in a slice lane or an issue row, is in the same column.
    for (const s of slices) expect(await x(s)).toBeGreaterThan(await x(plan));
    expect(new Set(await Promise.all(slices.map(x))).size).toBe(1);
    const ys = await Promise.all(slices.map(y));
    expect(ys[0]).toBeLessThan(ys[1]!);
    expect(ys[1]).toBeLessThan(ys[2]!);
    expect(at10.pr).toBe(at20.pr);
    expect(at10.pr42).toBe(at20.pr);
    // A question doesn't push the spec and plan right: they line up across requests' pages.
    expect(at10.spec).toBe(at30.spec);
    expect(at10.plan).toBeGreaterThan(at30.spec);
    expect(at20.issue).toBe(at10.slice);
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
    await openRequest(page, { repo: w, title: "Import" });
    await node(row30, "Spec").hover();
    await expect(page.getByRole("tooltip")).toHaveText("waits for questions #31");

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

test("finished requests are hidden from the sidebar, and Show finished brings back a task that closed while the factory ran and a finished spec; their pages draw every node", async ({ page }) => {
  const w = "acme/widget";
  h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  h.setIssues([
    { repo: w, number: 8, title: "Export to CSV", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:in-review"], prs: [{ url: `https://github.com/${w}/pull/9`, state: "OPEN" }] },
    // A spec whose only slice has its PR merged: every slice's PR is done, so the spec is finished though its own issue is open.
    { repo: w, number: 10, title: "Themes", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:tracking"] },
    { repo: w, number: 11, title: "Theme tokens", createdAt: "2026-12-02T00:00:00Z", labels: [], parent: 10, prs: [{ url: `https://github.com/${w}/pull/41`, state: "MERGED" }] },
  ]);
  const factory = h.start(["start"], { timeoutMs: 60_000 });
  try {
    await page.goto(await factory.ui);
    const group = page.getByRole("group", { name: w, exact: true });
    const row = (title: string) => group.getByRole("button", { name: title, exact: true });
    const toggle = group.getByRole("button", { name: "Show finished", exact: true });
    await expect(row("Export to CSV")).toBeVisible({ timeout: 30_000 });
    // F2.3: the finished spec is hidden from the start.
    await expect(row("Themes")).toHaveCount(0);
    await expect(row("Theme tokens")).toHaveCount(0);
    const row8 = await openRequest(page, { repo: w, title: "Export to CSV" });
    await expect.poll(() => nodes(row8), { timeout: 30_000 }).toEqual(["Issue #8:done", "PR #9:yourTurn", "Merged:next"]);

    // The PR merges and the issue closes: cleanup takes it out of review, and the request is finished.
    h.setIssues([
      { repo: w, number: 8, title: "Export to CSV", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:in-review"], state: "CLOSED", prs: [{ url: `https://github.com/${w}/pull/9`, state: "MERGED" }] },
      { repo: w, number: 10, title: "Themes", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:tracking"] },
      { repo: w, number: 11, title: "Theme tokens", createdAt: "2026-12-02T00:00:00Z", labels: [], parent: 10, prs: [{ url: `https://github.com/${w}/pull/41`, state: "MERGED" }] },
    ]);
    await expect(row("Export to CSV")).toHaveCount(0, { timeout: 15_000 });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(row("Export to CSV")).toHaveCount(1);
    await expect(row("Themes")).toHaveCount(1);
    await expect(row("Theme tokens")).toHaveCount(1);

    // A finished request's page still draws every node, and a finished PR no longer asks for the owner.
    const done8 = await openRequest(page, { repo: w, title: "Export to CSV" });
    await expect(done8).toContainText("Finished");
    await expect.poll(() => nodes(done8)).toEqual(["Issue #8:done", "PR #9:done", "Merged:next"]);
    const done10 = await openRequest(page, { repo: w, title: "Themes" });
    await expect.poll(() => nodes(done10)).toEqual(["Request:done", "Spec:done", "Plan:done", "Slice #11:done", "PR #41:done", "Merged:done"]);

    // Turning it off hides them again.
    await toggle.click();
    await expect(row("Export to CSV")).toHaveCount(0);
    await expect(row("Themes")).toHaveCount(0);
  } finally {
    await factory.stop();
  }
});
