// Slice 5 (#117) of the Repos tab (docs/specs/2026-12-10-factory-repos.md): F1.5, New request lists a new repo at
// once. Add a repo → New request lists it disabled with `Available after the next poll` → after the next poll it
// is selectable and a request for it creates its issue.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createHarness, sdlcFiles, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const NOT_LIVE = "Available after the next poll";

/** `owner/name`'s clone with a bare origin the factory can fetch: its recorded origin URL is GitHub's, and a local `insteadOf` rule sends git to the bare repo. */
function cloneOf(name: string, github: string): string {
  const clone = h.addRepo(name, sdlcFiles());
  const url = `https://github.com/${github}.git`;
  h.exec("git", ["-C", clone, "remote", "set-url", "origin", url]);
  h.exec("git", ["-C", clone, "config", `url.${join(h.root, `${name}.git`)}.insteadOf`, url]);
  return clone;
}

test("a repo added in Repos is listed disabled in New request at once, and selectable after the next poll", async ({ page, request }) => {
  // A long enough poll interval that the form is read between the Add and the next poll.
  h.writeConfig(`pollIntervalSeconds: 12\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  h.setIssues([]);
  h.setGithubRepos({ orgs: [], repos: { "factory-bot": [] }, exists: ["acme-org/gadget"] });
  const gadget = cloneOf("gadget", "acme-org/gadget");
  const release = join(h.root, "release");
  h.setClaude({ result: "BLOCKED: held", holdUntil: release });
  const file = join(h.home, ".shipit", "shipit.yml");

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const origin = new URL(url).origin;
    const token = url.split("#token=")[1]!;
    await page.goto(url);
    await expect(page.getByText(/Last poll/)).toBeVisible({ timeout: 15_000 });

    // F1.5: GET /api/repos has live per repo, and runs no gh.
    const ghBefore = h.calls("gh").length;
    const listed = async () => (await (await request.get(`${origin}/api/repos`, { headers: { "X-Shipit-Token": token } })).json()) as { github: string; live: boolean }[];
    expect((await listed()).map((r) => [r.github, r.live])).toEqual([["acme/widget", true]]);
    expect(h.calls("gh").length).toBe(ghBefore);

    // Add the repo (F2.5): it is in shipit.yml now, not yet loaded by the running factory.
    const added = await request.post(`${origin}/api/repos`, { headers: { "X-Shipit-Token": token }, data: { github: "acme-org/gadget", path: gadget } });
    expect(added.status()).toBe(201);
    expect(readFileSync(file, "utf8")).toContain("github: acme-org/gadget");
    expect((await listed()).map((r) => [r.github, r.live])).toEqual([["acme-org/gadget", false], ["acme/widget", true]]);

    await page.getByRole("tab", { name: "New request" }).click();
    const form = page.getByRole("tabpanel", { name: "New request" });
    await form.getByRole("combobox", { name: "Repo" }).click();
    const gadgetOption = page.getByRole("option", { name: /acme-org\/gadget/ });
    await expect(gadgetOption).toContainText(NOT_LIVE);
    await expect(gadgetOption).toHaveAttribute("data-disabled", "");
    await expect(page.getByRole("option", { name: "acme/widget" })).not.toHaveAttribute("data-disabled", "");
    await page.keyboard.press("Escape");

    // After the next poll the repo is selectable, and a request for it creates its issue in that repo.
    await form.getByRole("combobox", { name: "Repo" }).click();
    await expect(gadgetOption).not.toContainText(NOT_LIVE, { timeout: 30_000 });
    await gadgetOption.click();
    await form.getByLabel("Title").fill("For the new repo");
    await form.getByLabel("Request").fill("Built in the repo added a moment ago.");
    await form.getByRole("button", { name: "Send request" }).click();
    await expect(form.getByRole("link", { name: "#1" })).toHaveAttribute("href", "https://github.com/acme-org/gadget/issues/1", { timeout: 15_000 });
    expect(h.issues().find((i) => i.repo === "acme-org/gadget" && i.number === 1)!.title).toBe("For the new repo");
  } finally {
    writeFileSync(release, ""); // let any held run end, so stop() returns
    await factory.stop();
  }
});
