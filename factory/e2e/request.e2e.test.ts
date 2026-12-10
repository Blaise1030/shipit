import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const REQUEST = "factory:request";
const READY = "factory:ready";
const CONFLICT = "<!-- shipit-factory:conflict -->";

describe("a request becomes an issue and, if small, a PR", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  function writeConfig() {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(
      join(h.home, ".shipit", "shipit.yml"),
      `pollIntervalSeconds: 0.2
concurrency: 3
repos:
  - github: acme/widget
    path: ${h.repo}
`,
    );
  }

  const created = () => h.calls("gh").filter((c) => c.argv[0] === "issue" && c.argv[1] === "create");

  it("creates the request issue, builds it with /buildkit, and moves it to in review", () => {
    writeConfig();
    // #6 exists already, so the request is #7.
    h.setIssues([{ repo: "acme/widget", number: 6, title: "older", state: "CLOSED", labels: [] }]);

    const out = h.run(["request", "--repo", "acme/widget", "--title", "Add dark mode", "--build-model", "haiku", "Make the app follow the system theme."]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);
    expect(out.stdout.trim()).toBe("https://github.com/acme/widget/issues/7");
    const seven = h.issues().find((i) => i.number === 7)!;
    expect(seven.repo).toBe("acme/widget");
    expect(seven.title).toBe("Add dark mode");
    expect(seven.labels).toEqual([REQUEST]);
    expect(seven.body).toMatch(/^## Request\n\nMake the app follow the system theme\.$/m);
    expect(seven.body).toMatch(/^Models: build haiku$/m);

    // #9 has both ready and request: it isn't claimed, and gets one marked comment across two polls.
    h.setIssues([...h.issues(), { repo: "acme/widget", number: 9, title: "both", createdAt: "2026-12-01T00:00:00Z", labels: [READY, REQUEST] }]);
    h.setClaude({ result: "DONE: PR https://github.com/acme/widget/pull/8; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only" });

    const start = h.run(["start", "--max-polls", "2"]);
    expect(start.stderr).toBe("");
    expect(start.code).toBe(0);

    const prompts = h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]!.split("\n")[0]).toBe("/buildkit #7 --build-model haiku");
    expect(h.issues().find((i) => i.number === 7)!.labels).toEqual(["factory:in-review"]);

    const nine = h.issues().find((i) => i.number === 9)!;
    expect(nine.labels).toEqual([READY, REQUEST]);
    expect(nine.comments).toHaveLength(1);
    expect(nine.comments![0]).toContain(CONFLICT);
    expect(nine.comments![0]).toContain(`\`${READY}\``);
    expect(nine.comments![0]).toContain(`\`${REQUEST}\``);
    const edited = h.calls("gh").filter((c) => c.argv[0] === "issue" && c.argv[1] === "edit").map((c) => c.argv[2]);
    expect(edited).not.toContain("9");
  });

  it("refuses a repo that isn't in shipit.yml or isn't watching: creates nothing, exits non-zero, says why", () => {
    writeConfig();
    const unlisted = h.run(["request", "--repo", "acme/other", "--title", "T", "text"]);
    expect(unlisted.code).not.toBe(0);
    expect(unlisted.code).not.toBeNull();
    expect(unlisted.stderr).toMatch(/acme\/other isn't in .*shipit\.yml/);
    expect(unlisted.stdout).toBe("");

    // acme/widget lacks the request label on GitHub, so it isn't watching.
    h.setRepoLabels("acme/widget", ["factory:ready", "factory:blocked", "factory:building", "factory:in-review"]);
    const unwatched = h.run(["request", "--repo", "acme/widget", "--title", "T", "text"]);
    expect(unwatched.code).not.toBe(0);
    expect(unwatched.code).not.toBeNull();
    expect(unwatched.stderr).toMatch(/acme\/widget isn't watching: missing labels: .*factory:request/);
    expect(unwatched.stdout).toBe("");

    expect(created()).toEqual([]);
    expect(h.issues()).toEqual([]);
  });
});
