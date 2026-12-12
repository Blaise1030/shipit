// Requests sidebar, slice 1 (docs/specs/2026-12-12-factory-requests-sidebar.md F2.1, F2.2, F2.5, F3.1, F5.2): a repo's group lists
// its open requests (a spec with its slices nested, and a task) with titles, marks and `needs you`; Settings is in the footer and Home
// shows its prompt; a slice's click opens its parent's page with that slice marked; a reload keeps it; a repo removed through the API
// is Home. Screenshots go to the folder SHIPIT_SCREENSHOTS names.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openRequest } from "./openRequest.ts";
import { createHarness, sdlcFiles, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const w = "acme/widget";
const g = "acme/gadget";

test("a repo's group lists its specs (slices nested) and tasks with marks and needs you; a click opens the loop, a reload keeps it, a removed repo is Home", async ({ page, request }) => {
  test.setTimeout(240_000); // the first poll builds the rows the sidebar lists
  const gadget = h.addRepo("gadget", sdlcFiles());
  h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n  - github: ${g}\n    path: ${gadget}\n`);
  h.setIssues([
    // A spec request with two slices: the first is in review (its PR waits for the owner), the second waits.
    { repo: w, number: 10, title: "Themes", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:tracking"] },
    { repo: w, number: 12, title: "Theme picker", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:in-review"], parent: 10, prs: [{ url: `https://github.com/${w}/pull/42`, state: "OPEN" }] },
    { repo: w, number: 13, title: "Theme sync", createdAt: "2026-12-02T00:00:01Z", labels: [], parent: 10 },
    // A task: claimed, and its run holds, so it is running.
    { repo: w, number: 20, title: "Fix login", createdAt: "2026-12-04T00:00:00Z", labels: ["factory:ready"] },
    // Gadget: a spec waiting for approval, to be removed later.
    { repo: g, number: 4, title: "Sync", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:spec", "factory:awaiting-approval"] },
  ]);
  const release = join(h.root, "release");
  h.setClaude({ result: "BLOCKED: held", holdUntil: release });

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const origin = new URL(url).origin;
    const token = url.split("#token=")[1]!;
    await page.goto(url);

    // F2.5: Home shows its prompt, and Settings is in the footer.
    await expect(page.getByText("Pick a request or add a repository.")).toBeVisible({ timeout: 15_000 });
    const footer = page.locator('[data-slot="sidebar-footer"]');
    await expect(footer.getByRole("button", { name: "Settings" })).toBeVisible();

    // F2.1, F2.2: the widget group, + New request first, newest first, the slices nested, one mark each, `needs you` where it waits on the owner.
    const widget = page.getByRole("group", { name: w, exact: true });
    const names = widget.getByRole("button");
    await expect(names.filter({ hasText: /(\+ New request|Fix login|Themes|Theme picker|Theme sync)/ })).toHaveText(["+ New request", "Fix login", "Themes", "Theme picker" + "needs you", "Theme sync"], { timeout: 120_000 });
    const rowOf = (title: string) => widget.getByRole("button", { name: title, exact: true }).locator("xpath=ancestor::li[1]");
    await expect(rowOf("Fix login").locator("[data-mark]").first()).toHaveAttribute("data-mark", "spinner");
    await expect(rowOf("Theme picker").locator("[data-mark]")).toHaveAttribute("data-mark", "amber");
    await expect(rowOf("Theme picker").getByText("needs you")).toBeVisible();
    await expect(rowOf("Theme sync").locator("[data-mark]")).toHaveAttribute("data-mark", "grey");
    await expect(rowOf("Theme sync").getByText("needs you")).toHaveCount(0);
    await expect(rowOf("Fix login").getByText("needs you")).toHaveCount(0);
    // The spec row carries the badge for its slice.
    await expect(rowOf("Themes").getByText("needs you")).toHaveCount(2);
    // The other repo's request is in its own group only.
    await expect(widget.getByText("Sync", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("group", { name: g, exact: true }).getByRole("button", { name: "Sync", exact: true })).toBeVisible();

    // Tall enough for the whole sidebar.
    if (process.env.SHIPIT_SCREENSHOTS) await page.setViewportSize({ width: 1280, height: 1000 });
    if (process.env.SHIPIT_SCREENSHOTS) await page.screenshot({ path: join(process.env.SHIPIT_SCREENSHOTS, "requests-sidebar.png") });

    // F3.1: click a slice: its parent's page opens, with that slice's node marked. Slice #13 is not what the page would mark by
    // default (that is the slice whose PR waits on the owner), so this shows the click chooses the node.
    const loop = await openRequest(page, { repo: w, title: "Theme sync" });
    await expect(loop).toHaveAccessibleName(`${w} · Themes`);
    await expect(loop.getByTestId("node")).toHaveCount(8); // request, spec, plan, two slices with a PR each, merged
    await expect(loop.locator('[data-testid=node][data-current="true"]')).toHaveCount(1);
    await expect(loop.locator('[data-testid=node][data-current="true"]')).toHaveAttribute("data-label", "Slice #13");
    await expect(loop.locator("[data-testid=node][data-label='Issue #20']")).toHaveCount(0);
    await expect(widget.getByRole("button", { name: "Theme sync", exact: true })).toHaveAttribute("aria-current", "page");
    if (process.env.SHIPIT_SCREENSHOTS) await page.screenshot({ path: join(process.env.SHIPIT_SCREENSHOTS, "requests-sidebar-request-page.png") });

    // F5.2: a reload keeps the same request open.
    await page.reload();
    await expect(page.getByRole("region", { name: `${w} · Themes`, exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-testid=node][data-current="true"]')).toHaveAttribute("data-label", "Slice #13");

    // Opening Settings from the footer clears the open request; open gadget's, then remove gadget through the API: Home.
    await footer.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("region", { name: "Settings", exact: true })).toBeVisible();
    await openRequest(page, { repo: g, title: "Sync" });
    await expect(page.getByRole("region", { name: `${g} · Sync`, exact: true })).toBeVisible();
    const removed = await request.delete(`${origin}/api/repos/${g}`, { headers: { "X-Shipit-Token": token } });
    expect(removed.status()).toBe(200);
    await expect(page.getByText("Pick a request or add a repository.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("group", { name: g, exact: true })).toHaveCount(0);
  } finally {
    writeFileSync(release, "");
    await factory.stop();
  }
});
