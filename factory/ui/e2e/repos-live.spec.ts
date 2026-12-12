// Slice 5 (#117) of the Repos tab (docs/specs/2026-12-10-factory-repos.md), added through the Add repository dialog since slice 3
// of the requests sidebar: F1.5, New request lists a new repo at once. Add a repo → the sidebar shows its group, with New request disabled (`Available after the next poll`) → after the
// next poll it is enabled and a request for it creates its issue (sidebar F1.3, F2.3).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openAddRepo, openFlow, repoGroup } from "./openFlow.ts";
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

test("a repo added in the Add repository dialog has its sidebar group at once with New request disabled, and enabled after the next poll", async ({ page, request }) => {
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

    // Add the repo in the dialog (F2.5, requests-sidebar F1.2): it closes, and the repo is in shipit.yml, not yet loaded by the running factory.
    const dialog = await openAddRepo(page);
    await dialog.getByRole("searchbox", { name: "Search your repositories" }).fill("acme-org/gadget");
    await dialog.getByRole("button", { name: "Add acme-org/gadget" }).click();
    await dialog.getByLabel("Local folder").fill(gadget);
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog).toHaveCount(0);
    expect(readFileSync(file, "utf8")).toContain("github: acme-org/gadget");
    expect((await listed()).map((r) => [r.github, r.live])).toEqual([["acme-org/gadget", false], ["acme/widget", true]]);

    // Sidebar F1.3, F2.3: the new repo has its group at once (from GET /api/repos), its items disabled and badged, and New request says why.
    const gadgetGroup = repoGroup(page, "acme-org/gadget");
    await expect(gadgetGroup.getByText("waiting for the next poll")).toBeVisible({ timeout: 15_000 });
    const newRequest = gadgetGroup.getByRole("button", { name: "New request", exact: true });
    await expect(newRequest).toBeDisabled();
    await expect(newRequest).toHaveAttribute("title", NOT_LIVE);
    await expect(gadgetGroup.getByRole("button", { name: "+ New request", exact: true })).toBeDisabled();
    for (const item of ["Graph", "Inbox", "Terminal"]) await expect(gadgetGroup.getByRole("button", { name: item, exact: true }), item).toBeDisabled();
    await expect(page.getByRole("group", { name: "acme/widget", exact: true }).getByRole("button", { name: "New request", exact: true })).toBeEnabled();

    // After the next poll the repo is live: its items are enabled, and a request for it creates its issue in that repo.
    await expect(newRequest).toBeEnabled({ timeout: 30_000 });
    await expect(gadgetGroup.getByRole("button", { name: "+ New request", exact: true })).toBeEnabled();
    await expect(gadgetGroup.getByText("waiting for the next poll")).toHaveCount(0);
    const form = await openFlow(page, { repo: "acme-org/gadget", flow: "New request" });
    await expect(form.getByLabel("Repo")).toHaveValue("acme-org/gadget");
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
