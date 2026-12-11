// Slice 1 (#113) of the Repos tab (docs/specs/2026-12-10-factory-repos.md): open Repos, search your GitHub
// repos, Add one with its folder, see it checked and listed. The fake gh serves `repo list`, `api user`,
// `api user/orgs` and `repo view`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { createHarness, sdlcFiles, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** A hand-written shipit.yml with comments: an Add must keep them. */
const config = (repo: string, poll: number) => `# How many runs at once
concurrency: 2   # keep it low
pollIntervalSeconds: ${poll}
runTimeoutMinutes: 45
repos:
  - github: acme/widget   # the main one
    path: ${repo}
`;

/** `owner/name`'s clone with a bare origin the factory can fetch: its recorded origin URL is GitHub's, and a local `insteadOf` rule sends git to the bare repo. */
function cloneOf(name: string, github: string): string {
  const clone = h.addRepo(name, sdlcFiles());
  const url = `https://github.com/${github}.git`;
  h.exec("git", ["-C", clone, "remote", "set-url", "origin", url]);
  h.exec("git", ["-C", clone, "config", `url.${join(h.root, `${name}.git`)}.insteadOf`, url]);
  return clone;
}

const listed = () => h.setGithubRepos({
  orgs: ["acme-org"],
  repos: {
    "factory-bot": [
      { nameWithOwner: "acme/widget", pushedAt: ago(1) },
      { nameWithOwner: "factory-bot/notes", pushedAt: ago(30) },
      { nameWithOwner: "factory-bot/old-fork", pushedAt: ago(2), isArchived: true },
    ],
    "acme-org": [{ nameWithOwner: "acme-org/gadget", pushedAt: ago(3) }],
  },
});

const repoCalls = (what: string) => h.calls("gh").filter((c) => c.argv[0] === "repo" && c.argv[1] === what);

test("Repos lists watched and other repos, searches in the page, and adds one with its folder", async ({ page, request }) => {
  h.writeConfig(config(h.repo, 600));
  h.setIssues([]);
  listed();
  const gadget = cloneOf("gadget", "acme-org/gadget");
  const file = join(h.home, ".shipit", "shipit.yml");
  const before = readFileSync(file, "utf8");

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const token = url.split("#token=")[1]!;
    await page.goto(url);
    await openFlow(page, { flow: "Repos" }, { timeout: 15_000 });
    const watching = page.getByRole("region", { name: "Watching" });
    const others = page.getByRole("region", { name: "Your repositories" });

    // F1.1: the watched repo with its state once the first poll has checked it.
    await expect(watching.getByText("acme/widget")).toBeVisible({ timeout: 15_000 });
    await expect(watching).toContainText("watching", { timeout: 15_000 });
    // F1.2: the others, most recently pushed first, unwatched and not archived, each with its push time and Add.
    await expect(others.getByRole("listitem")).toHaveText([/acme-org\/gadget.*pushed 3 days ago/, /factory-bot\/notes.*pushed 30 days ago/]);
    await expect(others.getByRole("button", { name: "Add" })).toHaveCount(2);
    await expect(others).not.toContainText("old-fork");
    await expect(others).not.toContainText("acme/widget");

    // F1.3a: the search narrows the list in the page, without a request per keystroke.
    const listCalls = repoCalls("list").length;
    await others.getByRole("searchbox", { name: "Search your repositories" }).pressSequentially("NOTES");
    await expect(others.getByRole("listitem")).toHaveText([/factory-bot\/notes/]);
    expect(repoCalls("list").length).toBe(listCalls);
    await others.getByRole("searchbox", { name: "Search your repositories" }).fill("gad");
    await expect(others.getByRole("listitem")).toHaveText([/acme-org\/gadget/]);

    // F2.1: Add opens an inline form, empty, with Confirm and Cancel; Cancel closes it.
    await others.getByRole("button", { name: "Add" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const folder = others.getByLabel("Local folder");
    await expect(folder).toHaveValue("");
    await others.getByRole("button", { name: "Cancel" }).click();
    await expect(folder).toHaveCount(0);

    // F2.4: a folder whose origin is another repo is refused 400 naming the field, and the file is unchanged.
    await others.getByRole("button", { name: "Add" }).click();
    await folder.fill(h.repo);
    await others.getByRole("button", { name: "Confirm" }).click();
    await expect(others.getByRole("alert")).toContainText("path");
    expect(readFileSync(file, "utf8")).toBe(before);

    // F2.4: a folder inside the clone (docs/ is tracked in it), though its origin is right, is refused 400 naming path.
    const inside = await request.post(`${new URL(url).origin}/api/repos`, { headers: { "X-Shipit-Token": token }, data: { github: "acme-org/gadget", path: join(gadget, "docs") } });
    expect(inside.status()).toBe(400);
    expect(await inside.json()).toMatchObject({ field: "path", error: expect.stringContaining("top level") });
    expect(readFileSync(file, "utf8")).toBe(before);

    // F2.5: the right folder adds it: the file keeps its comments and has the repo, and the row shows its state.
    await folder.fill(gadget);
    await others.getByRole("button", { name: "Confirm" }).click();
    await expect(watching.getByText("acme-org/gadget")).toBeVisible();
    await expect(watching.getByRole("listitem").filter({ hasText: "acme-org/gadget" })).toContainText("watching");
    // F2.5b: it isn't live until the next poll.
    await expect(watching.getByRole("listitem").filter({ hasText: "acme-org/gadget" })).toContainText("waiting for the next poll");
    await expect(others).not.toContainText("acme-org/gadget");
    const after = readFileSync(file, "utf8");
    for (const kept of ["# How many runs at once", "# keep it low", "# the main one"]) expect(after).toContain(kept);
    expect(after).toContain("github: acme-org/gadget");
    expect(after).toContain(`path: ${gadget}`);

    // F1.2: the owners come from `gh api user` and `gh api user/orgs --paginate`, each owner's repos from `gh repo list <owner> --limit 1000`.
    const argv = h.calls("gh").map((c) => c.argv);
    expect(argv).toContainEqual(["api", "user"]);
    expect(argv).toContainEqual(["api", "user/orgs", "--paginate"]);
    for (const owner of ["factory-bot", "acme-org"]) expect(argv).toContainEqual(["repo", "list", owner, "--json", "nameWithOwner,pushedAt,isArchived", "--limit", "1000"]);
    // F2.4: the repo is looked up with `gh repo view <owner/name>`.
    expect(argv).toContainEqual(["repo", "view", "acme-org/gadget", "--json", "nameWithOwner"]);

    // F4.1a: no token 401; a foreign Origin 403; both before anything runs.
    const api = new URL(url).origin;
    const body = { github: "factory-bot/notes", path: h.repo };
    for (const route of [["GET", "/api/repos"], ["GET", "/api/github/repos"], ["POST", "/api/repos"]] as const) {
      const [method, path] = route;
      expect((await request.fetch(api + path, { method, ...(method === "POST" ? { data: body } : {}) })).status(), `${method} ${path}`).toBe(401);
      const foreign = await request.fetch(api + path, { method, headers: { "X-Shipit-Token": token, Origin: "http://evil.test" }, ...(method === "POST" ? { data: body } : {}) });
      expect(foreign.status(), `${method} ${path}`).toBe(403);
    }
    // F2.4: a value gh would read as a flag is refused 400 and gh is never asked.
    const views = repoCalls("view").length;
    const flag = await request.post(`${api}/api/repos`, { headers: { "X-Shipit-Token": token }, data: { github: "--help", path: h.repo } });
    expect(flag.status()).toBe(400);
    expect(await flag.json()).toMatchObject({ field: "github" });
    expect(repoCalls("view").length).toBe(views);
    expect(readFileSync(file, "utf8")).toBe(after);
  } finally {
    await factory.stop();
  }
});

test("a failing gh repo list shows its message in place of the second list, and Watching still renders", async ({ page }) => {
  h.writeConfig(config(h.repo, 600));
  h.setIssues([]);
  h.setGithubRepos({ listError: "gh: HTTP 502: bad gateway from github" });
  const factory = h.start(["start"], { timeoutMs: 60_000 });
  try {
    await page.goto(await factory.ui);
    await openFlow(page, { flow: "Repos" }, { timeout: 15_000 });
    await expect(page.getByRole("region", { name: "Watching" }).getByText("acme/widget")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("region", { name: "Your repositories" }).getByRole("alert")).toContainText("HTTP 502: bad gateway from github");
  } finally {
    await factory.stop();
  }
});

test("F4.2: an added repo is gated by the trust check: an issue readied by a user without write access is not claimed", async ({ request }) => {
  const READY = "factory:ready";
  h.writeConfig(config(h.repo, 1));
  h.setGithubRepos({ repos: { "factory-bot": [{ nameWithOwner: "acme/gadget", pushedAt: ago(1) }] } });
  const gadget = cloneOf("gadget", "acme/gadget");
  h.setPermissions("acme/gadget", { owner: "admin", mallory: "read" });
  h.setIssues([
    { repo: "acme/gadget", number: 1, title: "from mallory", createdAt: "2026-12-01T00:00:00Z", labels: [READY], labelEvents: [{ event: "labeled", label: READY, actor: "mallory" }] },
    { repo: "acme/gadget", number: 2, title: "from owner", createdAt: "2026-12-02T00:00:00Z", labels: [READY], labelEvents: [{ event: "labeled", label: READY, actor: "owner" }] },
  ]);
  h.setClaude({ result: "DONE: PR https://github.com/acme/gadget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only" });
  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    const added = await request.post(`${new URL(url).origin}/api/repos`, { headers: { "X-Shipit-Token": url.split("#token=")[1]! }, data: { github: "acme/gadget", path: gadget } });
    expect(added.status()).toBe(201);
    // The owner's issue is claimed on a later poll (the control); mallory's never is.
    const started = () => h.calls("claude").map((c) => /^\/buildit #(\d+)/.exec(c.argv[c.argv.indexOf("-p") + 1]!)?.[1]);
    await expect.poll(started, { timeout: 30_000 }).toEqual(["2"]);
    await new Promise((r) => setTimeout(r, 2_500));
    expect(started()).toEqual(["2"]);
    expect(h.issues().find((i) => i.number === 1)!.labels).toEqual([READY]);
  } finally {
    await factory.stop();
  }
});
