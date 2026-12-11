// Slice 2 (#114) of the Repos tab (docs/specs/2026-12-10-factory-repos.md): Add finds the clone itself (F2.2) and a
// repo the list doesn't show is added by typing its owner/name (F1.3b). The factory runs with a temp HOME, so
// ~/Developer is a folder of this test's making.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const config = (repo: string) => `pollIntervalSeconds: 600
repos:
  - github: acme/widget
    path: ${repo}
`;

/** `~/Developer/<name>`: a clone whose origin is `github`'s URL. */
function cloneInDeveloper(name: string, github: string, under = "Developer"): string {
  const path = join(h.home, under, name);
  mkdirSync(path, { recursive: true });
  h.exec("git", ["init", "-q", path]);
  h.exec("git", ["-C", path, "remote", "add", "origin", `https://github.com/${github}.git`]);
  return path;
}

test("Add shows the one clone found in ~/Developer, and nothing when there are two", async ({ page, request }) => {
  h.writeConfig(config(h.repo));
  h.setIssues([]);
  h.setGithubRepos({ repos: { "factory-bot": [
    { nameWithOwner: "factory-bot/gadget", pushedAt: ago(1) },
    { nameWithOwner: "factory-bot/notes", pushedAt: ago(2) },
    { nameWithOwner: "factory-bot/lost", pushedAt: ago(3) },
  ] } });
  const gadget = cloneInDeveloper("gadget", "factory-bot/gadget");
  cloneInDeveloper("notes", "factory-bot/notes");
  cloneInDeveloper("notes-copy", "FACTORY-BOT/Notes");
  cloneInDeveloper("lost", "factory-bot/lost", "Developer/nested");
  cloneInDeveloper("elsewhere", "factory-bot/lost", "Elsewhere");
  const file = join(h.home, ".shipit", "shipit.yml");

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const token = url.split("#token=")[1]!;
    await page.goto(url);
    await openFlow(page, { flow: "Repos" }, { timeout: 15_000 });
    const watching = page.getByRole("region", { name: "Watching" });
    const others = page.getByRole("region", { name: "Your repositories" });
    const row = (name: string) => others.getByRole("listitem").filter({ hasText: name });

    /** Click Add on a row and wait for the server's answer about its clones, so an empty folder is the answer and not a slow one. */
    const openAdd = async (name: string) => {
      const answered = page.waitForResponse((r) => r.url().includes("/api/clones"));
      await row(name).getByRole("button", { name: "Add" }).click();
      await answered;
      await expect(others.getByLabel("Local folder")).toBeVisible();
    };

    // Two clones: no folder filled in.
    await openAdd("factory-bot/notes");
    await expect(others.getByLabel("Local folder")).toHaveValue("");
    await others.getByRole("button", { name: "Cancel" }).click();

    // Only a clone one level inside ~/Developer counts: one nested deeper, or outside the searched folders, is not found.
    await openAdd("factory-bot/lost");
    await expect(others.getByLabel("Local folder")).toHaveValue("");
    await others.getByRole("button", { name: "Cancel" }).click();

    // One clone: the folder is filled in, and Confirm adds it as it is.
    await openAdd("factory-bot/gadget");
    await expect(others.getByLabel("Local folder")).toHaveValue(gadget);
    await others.getByRole("button", { name: "Confirm" }).click();
    await expect(watching.getByText("factory-bot/gadget")).toBeVisible();
    expect(readFileSync(file, "utf8")).toContain(`path: ${gadget}`);

    // The browser is told only the folders of the repo asked about, never another folder.
    const asked = await request.get(`${new URL(url).origin}/api/clones?github=factory-bot/notes`, { headers: { "X-Shipit-Token": token } });
    expect(asked.status()).toBe(200);
    const { folders } = (await asked.json()) as { folders: string[] };
    expect([...folders].sort()).toEqual([join(h.home, "Developer", "notes"), join(h.home, "Developer", "notes-copy")]);
    const none = await request.get(`${new URL(url).origin}/api/clones?github=factory-bot/lost`, { headers: { "X-Shipit-Token": token } });
    expect(await none.json()).toEqual({ folders: [] });
    // No token, no answer.
    expect((await request.get(`${new URL(url).origin}/api/clones?github=factory-bot/notes`)).status()).toBe(401);
  } finally {
    await factory.stop();
  }
});

test("an owner/name the list doesn't show is offered, added with its clone found, and listed", async ({ page }) => {
  h.writeConfig(config(h.repo));
  h.setIssues([]);
  h.setGithubRepos({ repos: { "factory-bot": [{ nameWithOwner: "factory-bot/notes", pushedAt: ago(2) }] }, exists: ["big-org/unlisted"] });
  const unlisted = cloneInDeveloper("unlisted", "big-org/unlisted");
  const file = join(h.home, ".shipit", "shipit.yml");

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    await page.goto(await factory.ui);
    await openFlow(page, { flow: "Repos" }, { timeout: 15_000 });
    const watching = page.getByRole("region", { name: "Watching" });
    const others = page.getByRole("region", { name: "Your repositories" });
    const search = others.getByRole("searchbox", { name: "Search your repositories" });

    // Partial text is not offered; the exact owner/name is.
    await search.fill("big-org");
    await expect(others.getByRole("button", { name: /^Add big-org/ })).toHaveCount(0);
    await search.fill("big-org/unlisted");
    await others.getByRole("button", { name: "Add big-org/unlisted" }).click();
    await expect(others.getByLabel("Local folder")).toHaveValue(unlisted);
    await others.getByRole("button", { name: "Confirm" }).click();

    // gh repo view checked it, and it is in shipit.yml and under Watching.
    await expect(watching.getByText("big-org/unlisted")).toBeVisible();
    expect(h.calls("gh").map((c) => c.argv)).toContainEqual(["repo", "view", "big-org/unlisted", "--json", "nameWithOwner"]);
    expect(readFileSync(file, "utf8")).toContain("github: big-org/unlisted");
  } finally {
    await factory.stop();
  }
});

test("an owner/name GitHub doesn't have is refused and the file is unchanged", async ({ page }) => {
  h.writeConfig(config(h.repo));
  h.setIssues([]);
  h.setGithubRepos({ repos: { "factory-bot": [{ nameWithOwner: "factory-bot/notes", pushedAt: ago(2) }] } });
  const file = join(h.home, ".shipit", "shipit.yml");
  const before = readFileSync(file, "utf8");

  const factory = h.start(["start"], { timeoutMs: 60_000 });
  try {
    await page.goto(await factory.ui);
    await openFlow(page, { flow: "Repos" }, { timeout: 15_000 });
    const others = page.getByRole("region", { name: "Your repositories" });
    await others.getByRole("searchbox", { name: "Search your repositories" }).fill("nobody/nothing");
    await others.getByRole("button", { name: "Add nobody/nothing" }).click();
    await others.getByLabel("Local folder").fill(h.repo);
    await others.getByRole("button", { name: "Confirm" }).click();
    await expect(others.getByRole("alert")).toContainText("github");
    expect(readFileSync(file, "utf8")).toBe(before);
  } finally {
    await factory.stop();
  }
});
