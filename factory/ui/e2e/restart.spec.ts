// Slice 2 (#76), F1.7: the factory restarts while the page is open; the old token gets 401, so the
// page clears it and says how to get back in.
import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

/** A port nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    }).on("error", reject);
  });
}

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

test("restarting start with the page open: the page clears its token and says to open the URL start printed", async ({ page }) => {
  const port = await freePort();
  // Restarted on the same port, so the open page's next refresh reaches the new factory.
  h.writeConfig(`pollIntervalSeconds: 60\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`, { uiPort: port });

  const first = h.start(["start"], { timeoutMs: 60_000 });
  let second: ReturnType<Harness["start"]> | undefined;
  try {
    await page.goto(await first.ui);
    await openFlow(page, { flow: "Graph" }, { timeout: 15_000 });
    await expect(page.getByText("No requests yet.")).toBeVisible();
    const old = await page.evaluate(() => sessionStorage.getItem("shipit-token"));
    expect(old).toMatch(/^[0-9a-f]{64}$/);

    await first.stop();
    second = h.start(["start"], { timeoutMs: 60_000 });
    const fresh = new URL(await second.ui).hash.slice("#token=".length);
    expect(fresh).not.toBe(old);

    // The next 5-second refresh sends the old token and gets 401.
    await expect(page.getByRole("alert")).toHaveText("The factory restarted: open the URL it printed", { timeout: 12_000 });
    expect(await page.evaluate(() => sessionStorage.getItem("shipit-token"))).toBeNull();
    // A reload without the new URL has no token: the page asks for the printed URL.
    await page.reload();
    await expect(page.getByRole("alert")).toHaveText("Open the URL that shipit-factory start printed");
    // Opening the new URL in this tab changes only the fragment (no reload); the page takes the new token.
    await page.goto(await second.ui);
    await openFlow(page, { flow: "Graph" }, { timeout: 15_000 });
    await expect(page.getByText("No requests yet.")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem("shipit-token"))).toBe(fresh);
  } finally {
    await first.stop();
    await second?.stop();
  }
});
