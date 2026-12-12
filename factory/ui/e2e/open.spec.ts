// Slice 1 (#75): open the UI from the printed URL and see each request, refreshed every 5 seconds.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openRequest } from "./openRequest.ts";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

const DONE = "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

/** The status file's lastPollAt: it changes once each poll has finished. */
function lastPoll(): string | null {
  const file = join(h.home, ".shipit", "status.json");
  if (!existsSync(file)) return null;
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as { lastPollAt: string | null }).lastPollAt;
  } catch {
    return null; // mid-rename
  }
}

test("start prints the UI URL; the Graph shows each request, refreshes, and the API keeps others out", async ({ page, request }) => {
  const w = "acme/widget";
  h.writeConfig(`pollIntervalSeconds: 4\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  h.setIssues([
    { repo: w, number: 7, title: "Dark mode", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:spec", "factory:awaiting-approval"] },
    { repo: w, number: 8, title: "Export to CSV", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:request"] },
  ]);
  // #8's run holds until released, so it shows as running; released, it ends DONE and #8 goes in review.
  const release = join(h.root, "release-8");
  h.setClaude({ result: DONE, holdUntil: release }, 8);

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{64}$/);
    const origin = new URL(url).origin;
    const token = new URL(url).hash.slice("#token=".length);

    await page.goto(url);
    // The token moves to sessionStorage and leaves the address bar.
    await expect.poll(() => page.url()).toBe(`${origin}/`);
    expect(await page.evaluate(() => sessionStorage.getItem("shipit-token"))).toBe(token);

    // Home is the first page (requests-sidebar F2.5): open each request from the sidebar.
    const group = page.getByRole("group", { name: w, exact: true });
    // #8 is claimed on the first poll; its page shows it running within a refresh.
    const row8 = await openRequest(page, { repo: w, title: "Export to CSV" }, { timeout: 15_000 });
    await expect(row8.getByRole("link", { name: /Request.*Running/ })).toBeVisible({ timeout: 15_000 });
    await expect(group.getByRole("button", { name: /^(Dark mode|Export to CSV)$/ })).toHaveCount(2);
    const row7 = await openRequest(page, { repo: w, title: "Dark mode" });
    await expect(row7.getByRole("link", { name: /Spec.*Your turn/ })).toBeVisible();
    // Clicking a node opens its GitHub URL in a new tab.
    const spec = row7.getByRole("link", { name: /Spec/ });
    await expect(spec).toHaveAttribute("href", "https://github.com/acme/widget/issues/7");
    await expect(spec).toHaveAttribute("target", "_blank");

    // The fake claude ends #8's run DONE: the next poll moves it to in review, so it is no longer
    // a request row but an issue row, its PR the owner's turn, and its page shows that within a refresh.
    writeFileSync(release, "");
    await expect.poll(() => h.issues().find((i) => i.number === 8)?.labels, { timeout: 15_000 }).toEqual(["factory:in-review"]);
    const review8 = await openRequest(page, { repo: w, title: "Export to CSV" });
    await expect(review8.getByRole("link", { name: /Request/ })).toHaveCount(0, { timeout: 12_000 });
    await expect(review8.locator('[data-testid=node][data-label="Issue #8"]')).toHaveAttribute("data-state", "done");
    await expect(review8.locator('[data-testid=node][data-label="PR"]')).toHaveAttribute("data-state", "yourTurn");
    await expect(group.getByRole("button", { name: "Dark mode", exact: true })).toHaveCount(1);

    // The API answers only with the token, and only to its own origin.
    expect((await request.get(`${origin}/api/state`)).status()).toBe(401);
    expect((await request.get(`${origin}/api/state`, { headers: { "X-Shipit-Token": "0".repeat(64) } })).status()).toBe(401);
    expect((await request.get(`${origin}/api/state`, { headers: { "X-Shipit-Token": token, Origin: "http://evil.test" } })).status()).toBe(403);
    const ok = await request.get(`${origin}/api/state`, { headers: { "X-Shipit-Token": token } });
    expect(ok.status()).toBe(200);
    expect(ok.headers()["etag"]).toBe(`"${((await ok.json()) as { etag: string }).etag}"`);

    // Right after a poll ends, page reloads and API calls run no gh command.
    const before = lastPoll();
    await expect.poll(lastPoll, { timeout: 10_000 }).not.toBe(before);
    const ghCalls = h.calls("gh").length;
    for (let i = 0; i < 10; i++) expect((await request.get(`${origin}/api/state`, { headers: { "X-Shipit-Token": token } })).status()).toBe(200);
    await page.reload();
    await expect(group.getByRole("button", { name: "Dark mode", exact: true })).toHaveCount(1);
    expect(h.calls("gh").length).toBe(ghCalls);
  } finally {
    writeFileSync(release, "");
    await factory.stop();
  }
});
