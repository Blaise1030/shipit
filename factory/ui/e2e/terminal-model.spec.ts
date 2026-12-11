// Terminal slice 3 (#102): a worktree folder and the model choice. Pick a worktree and `Other…` with a full ID, Start, and
// the fake claude got `--model <id>` in that folder; a flag-shaped ID is refused 400; a worktree with a build running is
// refused 422. Real factory, built UI, real xterm and node-pty; the idle kill is proved at unit level (F2.6b).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const DONE = "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only";
const wt = (n: number) => join(h.home, ".shipit", "worktrees", "acme-widget", `issue-${n}`);

async function pick(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("a worktree and Other… start claude with --model <id> there; a bad ID gets 400; a worktree with a build running gets 422", async ({ page, request }) => {
  h.writeConfig(`pollIntervalSeconds: 1\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  h.exec("git", ["worktree", "add", "-q", "--detach", wt(7), "main"]);
  h.setIssues([{ repo: "acme/widget", number: 5, title: "Build me", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:ready"] }]);
  const release = join(h.root, "release-5");
  h.setClaude({ result: DONE, holdUntil: release }, 5);
  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const origin = new URL(url).origin;
    const token = url.slice(url.indexOf("#token=") + "#token=".length);
    await factory.waitFor(/acme\/widget#5 running in/);

    await page.goto(url);
    await openFlow(page, { repo: "acme/widget", flow: "Terminal" });
    await page.getByRole("combobox", { name: "Folder" }).click();
    await expect(page.getByRole("option")).toHaveText([h.repo, wt(5), wt(7)]);
    await page.getByRole("option", { name: wt(7), exact: true }).click();
    await page.getByRole("combobox", { name: "Model" }).click();
    await expect(page.getByRole("option")).toHaveText(["Default", "opus", "sonnet", "haiku", "Other…"]);
    await page.getByRole("option", { name: "Other…", exact: true }).click();

    // A flag-shaped ID is refused by the server, and nothing starts.
    await page.getByLabel("Model ID").fill("--evil");
    await expect(page.getByText("claude --model --evil", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("status")).toContainText("model:");
    const evil = await request.post(`${origin}/api/terminal`, { headers: { "X-Shipit-Token": token }, data: { folder: wt(7), model: "--evil" } });
    expect(evil.status()).toBe(400);
    expect(h.claudeSessions()).toHaveLength(0);

    // A full ID starts claude in the worktree with --model.
    await page.getByLabel("Model ID").fill("claude-opus-5-5");
    await expect(page.getByText("claude --model claude-opus-5-5", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByTestId("terminal")).toContainText("fake claude ready");
    await expect.poll(() => h.claudeSessions().length).toBe(1);
    const [session] = h.claudeSessions();
    expect(session!.argv).toEqual(["--model", "claude-opus-5-5"]);
    expect(session!.cwd).toBe(wt(7));

    // The worktree with a build running is refused with its reason, in the page and by the API.
    await page.reload();
    await openFlow(page, { repo: "acme/widget", flow: "Terminal" });
    await pick(page, "Folder", wt(5));
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("status")).toHaveText("a build is running in this worktree");
    const running = await request.post(`${origin}/api/terminal`, { headers: { "X-Shipit-Token": token }, data: { folder: wt(5) } });
    expect(running.status()).toBe(422);
    expect(h.claudeSessions()).toHaveLength(1);
  } finally {
    writeFileSync(release, "");
    await factory.stop();
  }
});
