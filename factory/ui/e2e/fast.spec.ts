// Slice 9 (#83): the page stays fast when left open. An unchanged state's refresh gets 304 with no
// body (F6.2); a hidden tab makes no /api/state calls, and calls once as soon as it's shown (F6.7).
// F6.6 (only the changed row re-renders) is proved by Graph.memo.test.tsx's render count, so no counter ships.
import { expect, test, type Page } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

/** Hides or shows the tab, as the browser does when the owner switches tabs: headless Chromium never hides one itself. */
async function setVisible(page: Page, visible: boolean): Promise<void> {
  await page.evaluate((v) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (v ? "visible" : "hidden") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => !v });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visible);
}

test("left open: an unchanged state's refresh gets 304; a hidden tab makes no /api/state calls, and one as soon as it's shown", async ({ page }) => {
  const w = "acme/widget";
  // One poll in the test's life: the state doesn't change after it.
  h.writeConfig(`pollIntervalSeconds: 600\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  h.setIssues([{ repo: w, number: 7, title: "Dark mode", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:spec", "factory:awaiting-approval"] }]);

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const calls: { status: number; body: string; etag: string | undefined; ifNoneMatch: string | undefined }[] = [];
    page.on("response", async (res) => {
      if (new URL(res.url()).pathname !== "/api/state") return;
      calls.push({ status: res.status(), body: (await res.body().catch(() => Buffer.alloc(0))).toString(), etag: res.headers()["etag"], ifNoneMatch: res.request().headers()["if-none-match"] });
    });
    // The page's clock runs freely while it loads and the first poll lands, then pauses for the test to move it.
    await page.clock.install();
    await page.goto(await factory.ui);
    await openFlow(page, { flow: "Graph" }, { timeout: 20_000 });
    await expect(page.getByText("#7 Dark mode")).toBeVisible({ timeout: 20_000 });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
    // Let any refresh the pause fired land before counting.
    await page.waitForTimeout(500);
    await expect.poll(() => calls.length).toBeGreaterThan(0);
    const before = calls.length;
    const got = calls.findLast((c) => c.status === 200)!.etag;
    expect(got).toMatch(/^"[0-9a-f]+"$/);

    // F6.2: the next refresh sends the ETag it last got; the state is unchanged, so 304 with no body.
    await page.clock.runFor(5_000);
    await expect.poll(() => calls.length).toBe(before + 1);
    expect(calls[before]!.status).toBe(304);
    expect(calls[before]!.body).toBe("");
    expect(calls[before]!.ifNoneMatch).toBe(got);
    // The page still shows the state it had.
    await expect(page.getByText("#7 Dark mode")).toBeVisible();

    // F6.7: hidden for 15 s, three refreshes' worth: no /api/state calls.
    await setVisible(page, false);
    await page.clock.runFor(15_000);
    await page.waitForTimeout(500);
    expect(calls.length).toBe(before + 1);

    // Shown again: one call at once, with no time passing on the page's clock.
    await setVisible(page, true);
    await expect.poll(() => calls.length).toBe(before + 2);
    await page.waitForTimeout(500);
    expect(calls.length).toBe(before + 2);
    expect(calls[before + 1]!.status).toBe(304);
    // And the 5-second refresh runs again after it.
    await page.clock.runFor(5_000);
    await expect.poll(() => calls.length).toBe(before + 3);
  } finally {
    await factory.stop();
  }
});
