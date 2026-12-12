// Factory sidebar (docs/specs/2026-12-12-factory-sidebar.md): two watched repos. The groups list only their repo's requests,
// New request's repo is fixed, a terminal session survives a switch and a second repo's Terminal is
// separate. (A repo that isn't live yet has its items disabled: ui/e2e/repos-live.spec.ts.) Screenshots go to
// docs/demos/factory-sidebar/ when SHIPIT_SCREENSHOTS names that folder.
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { openNewRequest, openRequest } from "./openRequest.ts";
import { createHarness, sdlcFiles, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const w = "acme/widget";
const g = "acme/gadget";
const SPEC = ["factory:spec", "factory:awaiting-approval"];
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("the sidebar groups the views by repo: each repo's requests, New request and Terminal are scoped to it", async ({ page }) => {
  const gadget = h.addRepo("gadget", sdlcFiles());
  h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n  - github: ${g}\n    path: ${gadget}\n`);
  h.setIssues([
    { repo: w, number: 7, title: "Dark mode", createdAt: "2026-12-01T00:00:00Z", labels: SPEC },
    { repo: g, number: 4, title: "Sync", createdAt: "2026-12-02T00:00:00Z", labels: SPEC },
    { repo: g, number: 5, title: "Themes", createdAt: "2026-12-03T00:00:00Z", labels: SPEC },
  ]);
  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    await page.goto(await factory.ui);

    // F1.1, F1.2, F1.3: the sidebar replaces the tabs; a group per repo, then Factory (no All repos group, requests-sidebar F2.6).
    const side = page.locator('[data-slot="sidebar"]');
    await expect(side.getByText("shipit factory")).toBeVisible({ timeout: 15_000 });
    await expect(side.getByText(/Last poll/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("group")).toHaveCount(3);
    await expect(page.getByRole("group").nth(2)).toHaveAccessibleName("Factory");
    await expect(page.getByRole("group", { name: "All repos", exact: true })).toHaveCount(0);
    await expect(page.getByRole("group", { name: g, exact: true }).getByRole("button")).toHaveText(["+ New request", "Themes", "Sync", "Terminal"], { timeout: 30_000 });
    await expect(page.getByRole("group", { name: w, exact: true }).getByRole("button")).toHaveText(["+ New request", "Dark mode", "Terminal"], { timeout: 30_000 });
    await expect(page.getByRole("group", { name: "Factory", exact: true }).getByRole("button")).toHaveText(["Repos", "Settings"]);
    // The fixed Graph, Inbox and New request items are gone.
    for (const old of ["Graph", "Inbox", "New request"]) await expect(page.getByRole("button", { name: old, exact: true })).toHaveCount(0);

    // F1.4: nothing is current on Home (requests-sidebar F2.5), and a click moves it.
    await expect(page.getByText("Pick a request or add a repository.")).toBeVisible();
    await expect(page.locator('[aria-current="page"]')).toHaveCount(0);

    // A repo's group lists only its own requests, and a click makes the request current.
    const gadgetGroup = page.getByRole("group", { name: g, exact: true });
    await expect(gadgetGroup.getByRole("button", { name: "Dark mode", exact: true })).toHaveCount(0);
    await openRequest(page, { repo: g, title: "Sync" });
    await expect(page.locator('[aria-current="page"]')).toHaveCount(1);
    const widgetRequest = await openRequest(page, { repo: w, title: "Dark mode" });
    await expect(widgetRequest.getByRole("heading", { name: "#7 Dark mode: Spec" })).toBeVisible();

    // F2.2: `needs you` marks what waits on you, per repo's rows.
    const badge = (group: string, title: string) => page.getByRole("group", { name: group, exact: true }).getByRole("button", { name: title, exact: true }).locator("xpath=following-sibling::*[@data-slot='sidebar-menu-badge']");
    await expect(badge(g, "Sync")).toHaveText("needs you");
    await expect(badge(g, "Themes")).toHaveText("needs you");
    await expect(badge(w, "Dark mode")).toHaveText("needs you");

    // F2.3: New request's Repo is the repo of the group's row, and can't be changed.
    const form = await openNewRequest(page, g);
    await expect(form.getByLabel("Repo")).toHaveValue(g);
    await expect(form.getByLabel("Repo")).not.toBeEditable();

    // F1.5: the current item is kept for this browser tab across a reload; collapse leaves only icons.
    await openRequest(page, { repo: w, title: "Dark mode" });
    await page.reload();
    await expect(page.getByRole("region", { name: `${w} · Dark mode`, exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("group", { name: w, exact: true }).getByRole("button", { name: "Dark mode", exact: true })).toHaveAttribute("aria-current", "page");

    // The component animates a collapse for 200 ms: wait for the width, not the attribute.
    const width = async () => (await side.boundingBox())!.width;
    if (process.env.SHIPIT_SCREENSHOTS) {
      const shot = (name: string) => page.screenshot({ path: join(process.env.SHIPIT_SCREENSHOTS!, name) });
      await openRequest(page, { repo: g, title: "Sync" });
      await shot("sidebar-two-repos.png");
      await shot("sidebar-open.png");
      await page.getByRole("button", { name: "Toggle Sidebar" }).click();
      await expect.poll(width).toBeLessThan(100);
      await shot("sidebar-collapsed.png");
      await page.getByRole("button", { name: "Toggle Sidebar" }).click();
      await expect.poll(width).toBeGreaterThan(200);
    }
    await page.getByRole("button", { name: "Toggle Sidebar" }).click();
    await expect(side).toHaveAttribute("data-state", "collapsed");
    // The panel widens: the sidebar shrinks to its icons (the component animates this for 200 ms).
    await expect.poll(width).toBeLessThan(100);
    // Collapsed, the group labels are hidden: a repo's item says whose it is in its tooltip.
    await page.getByRole("group", { name: g, exact: true }).getByRole("button", { name: "Terminal", exact: true }).hover();
    await expect(page.getByRole("tooltip")).toHaveText(`${g} · Terminal`);
    await page.reload();
    await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute("data-state", "collapsed", { timeout: 15_000 });
  } finally {
    await factory.stop();
  }
});

test("a terminal session survives switching items, and the second repo's Terminal is its own", async ({ page }) => {
  const gadget = h.addRepo("gadget", sdlcFiles());
  h.writeConfig(`pollIntervalSeconds: 4\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n  - github: ${g}\n    path: ${gadget}\n`);
  h.setIssues([
    { repo: w, number: 7, title: "Dark mode", createdAt: "2026-12-01T00:00:00Z", labels: SPEC },
    { repo: g, number: 4, title: "Sync", createdAt: "2026-12-02T00:00:00Z", labels: SPEC },
  ]);
  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    await page.goto(await factory.ui);

    // F2.4: Folder lists only that repo's path.
    const widgetTerminal = await openFlow(page, { repo: w, flow: "Terminal" }, { timeout: 15_000 });
    await expect(widgetTerminal.getByRole("combobox", { name: "Folder" })).toHaveText(h.repo);
    await widgetTerminal.getByRole("button", { name: "Start" }).click();
    await expect(widgetTerminal.getByTestId("terminal")).toContainText("fake claude ready");
    const [first] = h.claudeSessions();
    expect(first!.cwd).toBe(h.repo);

    // F2.5: leaving it ends nothing; the session is still there when we come back.
    await openRequest(page, { repo: w, title: "Dark mode" }, { timeout: 30_000 });
    await openRequest(page, { repo: g, title: "Sync" });
    expect(alive(first!.pid)).toBe(true);
    const gadgetTerminal = await openFlow(page, { repo: g, flow: "Terminal" });
    await expect(gadgetTerminal.getByRole("combobox", { name: "Folder" })).toHaveText(gadget);
    await expect(gadgetTerminal.getByRole("button", { name: "Start" })).toBeEnabled();
    await expect(gadgetTerminal.getByTestId("terminal")).toBeHidden();
    await gadgetTerminal.getByRole("button", { name: "Start" }).click();
    await expect(gadgetTerminal.getByTestId("terminal")).toContainText("fake claude ready");
    await expect.poll(() => h.claudeSessions().length).toBe(2);
    expect(h.claudeSessions().map((s) => s.cwd).sort()).toEqual([gadget, h.repo].sort());

    const back = await openFlow(page, { repo: w, flow: "Terminal" });
    await expect(back.getByTestId("terminal")).toContainText("fake claude ready");
    await expect(back.getByRole("button", { name: "Start" })).toBeDisabled(); // still running
    await back.getByTestId("terminal").click();
    await page.keyboard.type("hi");
    await page.keyboard.press("Enter");
    await expect(back.getByTestId("terminal")).toContainText("echo:hi");
    expect(alive(first!.pid)).toBe(true);
    expect(h.claudeSessions()).toHaveLength(2);
  } finally {
    await factory.stop();
  }
});
