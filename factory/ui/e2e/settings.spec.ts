// Slice 7 (#81): see the settings in shipit.yml and save a change to them, comments and all.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

const w = "acme/widget";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

/** A hand-written shipit.yml: comments, odd spacing before them, a quoted value, and fields Settings doesn't edit. */
const config = (repo: string) => `# How many runs at once
concurrency: 2   # keep it low
pollIntervalSeconds: 600
runTimeoutMinutes: 45

# Model per role
models:
  build: sonnet
  review: "sonnet"    # cheaper for now
labels:
  ready: factory:go
worktreeRoot: ~/.shipit/worktrees
logDir: ~/.shipit/logs
allowedTools: [Read, Grep]
repos:
  - github: ${w}   # the main one
    path: ${repo}
`;

test("Settings shows shipit.yml's settings, saves only what changed, and refuses an invalid change", async ({ page, request }) => {
  h.writeConfig(config(h.repo));
  h.setIssues([]);
  const file = join(h.home, ".shipit", "shipit.yml");
  const before = readFileSync(file, "utf8");

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    await page.goto(url);
    await page.getByRole("tab", { name: "Settings" }).click({ timeout: 15_000 });
    const settings = page.getByRole("tabpanel", { name: "Settings" });

    // F5.1: each setting with its current value; a setting the file leaves out shows its default.
    await expect(settings.getByLabel("Concurrency")).toHaveValue("2", { timeout: 15_000 });
    await expect(settings.getByLabel("Poll interval (seconds)")).toHaveValue("600");
    await expect(settings.getByLabel("Run timeout (minutes)")).toHaveValue("45");
    await expect(settings.getByLabel("Budget (USD)")).toHaveValue("");
    const models = settings.getByRole("group", { name: "Default models" });
    await expect(models.getByLabel("Build model")).toHaveValue("sonnet");
    await expect(models.getByLabel("Review model")).toHaveValue("sonnet");
    const repo = settings.getByRole("group", { name: w });
    await expect(repo.getByLabel("GitHub repo")).toHaveValue(w);
    await expect(repo.getByLabel("Path")).toHaveValue(h.repo);

    // F5.7: label names, worktreeRoot, logDir, allowedTools and ui aren't shown.
    for (const hidden of [/label/i, /worktree/i, /log ?dir/i, /allowed ?tools/i, /port/i]) {
      await expect(settings.getByText(hidden)).toHaveCount(0);
      await expect(settings.getByLabel(hidden)).toHaveCount(0);
    }
    await expect(settings).not.toContainText("factory:go");
    const shown = await settings.locator("input, textarea, select").evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
    for (const hidden of ["factory:go", "~/.shipit/worktrees", "~/.shipit/logs", "Read", "Grep", "0"]) expect(shown, hidden).not.toContain(hidden);

    // F5.2: save two changes: the file differs only in those two values, comments and spacing kept.
    await settings.getByLabel("Concurrency").fill("1");
    await models.getByLabel("Review model").fill("opus");
    await settings.getByRole("button", { name: "Save" }).click();
    await expect(settings.getByRole("status")).toHaveText("Saved to shipit.yml. It applies at the next poll.");
    expect(readFileSync(file, "utf8")).toBe(
      before.replace("concurrency: 2   # keep it low", "concurrency: 1   # keep it low").replace(`review: "sonnet"    #`, "review: opus    #"),
    );

    // F5.3: concurrency 0 is refused by field path, and the file is unchanged.
    const saved = readFileSync(file, "utf8");
    await settings.getByLabel("Concurrency").fill("0");
    await settings.getByRole("button", { name: "Save" }).click();
    await expect(settings.getByRole("alert")).toContainText("concurrency: must be a whole number greater than 0");
    await expect(settings.getByLabel("Concurrency")).toHaveAttribute("aria-invalid", "true");
    expect(readFileSync(file, "utf8")).toBe(saved);

    // The API answers the same 400 by field path; the write route sits behind the token and Origin checks.
    const origin = new URL(url).origin;
    const token = new URL(url).hash.slice("#token=".length);
    const current = await (await request.get(`${origin}/api/settings`, { headers: { "X-Shipit-Token": token } })).json();
    const put = (data: unknown, headers: Record<string, string> = { "X-Shipit-Token": token }) => request.put(`${origin}/api/settings`, { headers, data });
    const refused = await put({ ...current, concurrency: 0 });
    expect(refused.status()).toBe(400);
    expect(await refused.json()).toEqual({ errors: [{ path: "concurrency", message: "must be a whole number greater than 0" }] });
    expect((await put({ ...current, concurrency: 3 }, {})).status()).toBe(401);
    expect((await put({ ...current, concurrency: 3 }, { "X-Shipit-Token": token, Origin: "http://evil.test" })).status()).toBe(403);
    expect(readFileSync(file, "utf8")).toBe(saved);
  } finally {
    await factory.stop();
  }
});
