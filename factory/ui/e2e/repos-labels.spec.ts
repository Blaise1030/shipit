// Slice 3 (#115) of the Repos tab (docs/specs/2026-12-10-factory-repos.md F2.6): a watched repo that is missing labels
// shows Create labels; one click creates that repo's missing labels only, shows each name, and the row's state changes.
import { expect, test } from "@playwright/test";
import { openFlow } from "./openFlow.ts";
import { createHarness, sdlcFiles, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const ALL = [
  "factory:ready", "factory:blocked", "factory:building", "factory:in-review",
  "factory:request", "factory:spec", "factory:plan", "factory:tracking", "factory:question",
  "factory:answered", "factory:awaiting-approval", "factory:approved", "factory:changes-requested",
];
const without = (...names: string[]) => ALL.filter((n) => !names.includes(n));

test("Create labels creates one repo's missing labels, shows each name, and the row shows its new state", async ({ page, request }) => {
  const gadget = h.addRepo("gadget", sdlcFiles());
  h.writeConfig(`pollIntervalSeconds: 600
repos:
  - github: acme/widget
    path: ${h.repo}
  - github: acme/gadget
    path: ${gadget}
`);
  h.setIssues([]);
  // Both repos are missing labels; only widget's may be created.
  h.setRepoLabels("acme/widget", without("factory:spec", "factory:plan"));
  h.setRepoLabels("acme/gadget", without("factory:question"));

  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    const url = await factory.ui;
    await page.goto(url);
    await openFlow(page, { flow: "Repos" }, { timeout: 15_000 });
    const watching = page.getByRole("region", { name: "Watching" });
    const widget = watching.getByRole("listitem").filter({ hasText: "acme/widget" });
    const other = watching.getByRole("listitem").filter({ hasText: "acme/gadget" });

    await expect(widget).toContainText("missing labels: factory:spec, factory:plan", { timeout: 15_000 });
    await expect(other).toContainText("missing labels: factory:question", { timeout: 15_000 });

    await widget.getByRole("button", { name: "Create labels" }).click();

    // Each name created is shown, and the row shows its new state.
    await expect(widget).toContainText("created factory:spec, factory:plan");
    await expect(widget).not.toContainText("missing labels");
    await expect(widget).toContainText("watching");
    await expect(widget.getByRole("button", { name: "Create labels" })).toHaveCount(0);

    // The fake gh got exactly those two creations, in that repo, and none in the other.
    const creations = h.calls("gh").filter((c) => c.argv[0] === "label" && c.argv[1] === "create").map((c) => c.argv);
    expect(creations).toEqual([
      ["label", "create", "factory:spec", "-R", "acme/widget"],
      ["label", "create", "factory:plan", "-R", "acme/widget"],
    ]);
    expect(h.repoLabels("acme/widget").sort()).toEqual([...ALL].sort());
    expect(h.repoLabels("acme/gadget")).toEqual(without("factory:question"));
    await expect(other).toContainText("missing labels: factory:question");
    await expect(other.getByRole("button", { name: "Create labels" })).toBeVisible();

    // The route needs the token and a matching Origin, and a repo that isn't watched is refused 400.
    const api = new URL(url).origin;
    const token = url.split("#token=")[1]!;
    const send = { data: { github: "acme/gadget" } };
    expect((await request.post(`${api}/api/repos/labels`, send)).status()).toBe(401);
    expect((await request.post(`${api}/api/repos/labels`, { ...send, headers: { "X-Shipit-Token": token, Origin: "http://evil.test" } })).status()).toBe(403);
    expect((await request.post(`${api}/api/repos/labels`, { headers: { "X-Shipit-Token": token }, data: { github: "acme/unwatched" } })).status()).toBe(400);
    expect(h.repoLabels("acme/gadget")).toEqual(without("factory:question"));
  } finally {
    await factory.stop();
  }
});
