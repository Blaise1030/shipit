// Slice 4 (#116) of the Repos tab (docs/specs/2026-12-10-factory-repos.md): Stop watching a repo. It leaves
// shipit.yml and the list; with an in-review issue it is refused 409; Settings opened after an Add or a Stop shows
// the current repos; a request without the token gets 401 and a bad Origin 403.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createHarness, sdlcFiles, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

/** A hand-written shipit.yml with comments: a Stop must keep them. */
const config = (widget: string, gadget: string) => `# How many runs at once
concurrency: 2   # keep it low
pollIntervalSeconds: 1
runTimeoutMinutes: 45
repos:
  - github: acme/widget   # the main one
    path: ${widget}
  - github: acme/gadget   # the second
    path: ${gadget}
`;

const IN_REVIEW = "factory:in-review";

test("Stop watching removes a repo from shipit.yml and the list; one with an in-review issue is refused 409; Settings and the token checks hold", async ({ page, request }) => {
  const gadget = h.addRepo("gadget", sdlcFiles());
  h.writeConfig(config(h.repo, gadget));
  h.setIssues([{ repo: "acme/widget", number: 5, title: "in review", createdAt: "2026-12-01T00:00:00Z", labels: [IN_REVIEW], prs: [{ url: "https://github.com/acme/widget/pull/9", state: "OPEN" }] }]);
  const file = join(h.home, ".shipit", "shipit.yml");

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const origin = new URL(url).origin;
    const token = url.split("#token=")[1]!;
    const t = { "X-Shipit-Token": token };

    // F4.1b: no token is 401, a bad Origin or Host is 403, and the file is untouched.
    const before = readFileSync(file, "utf8");
    expect((await request.delete(`${origin}/api/repos/acme/gadget`)).status()).toBe(401);
    expect((await request.delete(`${origin}/api/repos/acme/gadget`, { headers: { ...t, Origin: "http://evil.test" } })).status()).toBe(403);
    expect((await request.delete(`${origin}/api/repos/acme/gadget`, { headers: { ...t, Host: "evil.test" } })).status()).toBe(403);
    expect(readFileSync(file, "utf8")).toBe(before);
    // F3.1: a malformed name is 400.
    expect((await request.delete(`${origin}/api/repos/acme`, { headers: t })).status()).toBe(400);

    await page.goto(url);
    await page.getByRole("tab", { name: "Repos" }).click({ timeout: 15_000 });
    const watching = page.getByRole("region", { name: "Watching" });
    await expect(watching.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });

    // The first poll has run (its state is built after cleanup, which notes the in-review issue).
    await expect.poll(async () => (await (await request.get(`${origin}/api/state`, { headers: t })).json()).lastPollAt, { timeout: 30_000 }).not.toBeNull();
    // F3.2: once the poll has seen the in-review issue, widget is refused 409 with the reason and nothing changes.
    const refused = await request.delete(`${origin}/api/repos/acme/widget`, { headers: t });
    expect(refused.status()).toBe(409);
    expect((await refused.json()).error).toContain("acme/widget has running or in-review issues");
    expect(readFileSync(file, "utf8")).toBe(before);
    await watching.getByRole("listitem").filter({ hasText: "acme/widget" }).getByRole("button", { name: "Stop watching" }).click();
    await expect(watching.getByRole("listitem").filter({ hasText: "acme/widget" }).getByRole("alert")).toContainText("has running or in-review issues");
    await expect(watching.getByRole("listitem")).toHaveCount(2);
    expect(readFileSync(file, "utf8")).toBe(before);

    // F3.3: Settings shows both repos now.
    await page.getByRole("tab", { name: "Settings" }).click();
    const settings = page.getByRole("tabpanel", { name: "Settings" });
    await expect(settings.getByRole("group", { name: "acme/gadget" })).toBeVisible({ timeout: 15_000 });

    // F3.1: Stop watching gadget (nothing in flight): the button removes it from the list and the file, comments kept.
    await page.getByRole("tab", { name: "Repos" }).click();
    await watching.getByRole("listitem").filter({ hasText: "acme/gadget" }).getByRole("button", { name: "Stop watching" }).click();
    await expect(watching.getByRole("listitem")).toHaveCount(1);
    await expect(watching).not.toContainText("acme/gadget");
    const after = readFileSync(file, "utf8");
    expect(after).not.toContain("acme/gadget");
    expect(after).not.toContain("# the second");
    for (const kept of ["# How many runs at once", "# keep it low", "# the main one", "github: acme/widget"]) expect(after).toContain(kept);

    // F3.3: Settings opened after the Stop shows the current repos, so a save can't bring gadget back.
    await page.getByRole("tab", { name: "Settings" }).click();
    await expect(settings.getByRole("group", { name: "acme/widget" })).toBeVisible({ timeout: 15_000 });
    await expect(settings.getByRole("group", { name: "acme/gadget" })).toHaveCount(0);
    // Its issues are untouched: no gh write ran.
    expect(h.calls("gh").filter((c) => c.argv[0] === "issue" && ["edit", "close", "comment"].includes(c.argv[1]!))).toEqual([]);
  } finally {
    await factory.stop();
  }
});
