import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Call, type Harness } from "./harness/index.ts";

const ORCHESTRATOR_LINE =
  "You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.";
const PR_URL = "https://github.com/acme/widget/pull/8";

/** The label edits the fake gh received, as { issue, add, remove }. */
function labelEdits(calls: Call[]) {
  const values = (argv: string[], flag: string) =>
    argv.flatMap((a, i) => (a === flag ? argv[i + 1]!.split(",") : []));
  return calls
    .filter((c) => c.argv[0] === "issue" && c.argv[1] === "edit")
    .map((c) => ({ issue: c.argv[2], add: values(c.argv, "--add-label"), remove: values(c.argv, "--remove-label") }));
}

describe("a ready issue becomes a PR", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  it("claims issue #7, runs /buildkit in its worktree, logs the stream and moves it to in-review", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(
      join(h.home, ".shipit", "shipit.yml"),
      `pollIntervalSeconds: 60
concurrency: 1
allowedTools: [Read, Edit, "Bash(git:*)"]
repos:
  - github: acme/widget
    path: ${h.repo}
`,
    );
    h.setIssues([{ repo: "acme/widget", number: 7, title: "Add a widget", labels: ["factory:ready"] }]);
    h.setClaude({ result: `Built it.\nDONE: PR ${PR_URL}; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only` });
    // origin moves ahead of the local clone: the worktree must start from what the poll fetches.
    const other = join(h.root, "other");
    h.exec("git", ["clone", "-q", h.origin, other]);
    writeFileSync(join(other, "new.md"), "new\n");
    h.exec("git", ["-C", other, "add", "new.md"]);
    h.exec("git", ["-C", other, "-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", "commit", "-q", "-m", "ahead"]);
    expect(h.exec("git", ["-C", other, "push", "-q", "origin", "main"]).code).toBe(0);
    const originTip = h.exec("git", ["--git-dir", h.origin, "rev-parse", "main"]).stdout.trim();
    expect(originTip).not.toBe(h.exec("git", ["rev-parse", "HEAD"]).stdout.trim());

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(/acme\/widget\s.*watching/);

    // Claimed (building in, ready and blocked out), then moved to in-review once the run reported DONE.
    expect(labelEdits(h.calls("gh"))).toEqual([
      { issue: "7", add: ["factory:building"], remove: ["factory:ready", "factory:blocked"] },
      { issue: "7", add: ["factory:in-review"], remove: ["factory:building"] },
    ]);
    expect(h.issues()[0]!.labels).toEqual(["factory:in-review"]);

    // The worktree is detached at origin's main as fetched by the poll.
    const worktree = join(h.home, ".shipit", "worktrees", "acme-widget", "issue-7");
    expect(existsSync(worktree)).toBe(true);
    expect(h.exec("git", ["-C", worktree, "rev-parse", "HEAD"]).stdout.trim()).toBe(originTip);

    // claude ran once, in the worktree, with /buildkit #7, the orchestrator line and the allowlist.
    const [run, ...more] = h.calls("claude");
    expect(more).toEqual([]);
    expect(run!.cwd).toBe(worktree);
    const prompt = run!.argv[run!.argv.indexOf("-p") + 1]!;
    expect(prompt.startsWith("/buildkit #7\n")).toBe(true);
    expect(prompt).toContain(ORCHESTRATOR_LINE);
    expect(run!.argv).toEqual(expect.arrayContaining(["--output-format", "stream-json"]));
    const tools = run!.argv.indexOf("--allowedTools");
    expect(run!.argv.slice(tools + 1, tools + 4)).toEqual(["Read", "Edit", "Bash(git:*)"]);

    // The full stream is logged.
    const logDir = join(h.home, ".shipit", "logs", "acme-widget");
    const logs = readdirSync(logDir);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^issue-7-\d{8}T\d{6}Z\.jsonl$/);
    const events = readFileSync(join(logDir, logs[0]!), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { type: string });
    expect(events.map((e) => e.type)).toEqual(["system", "assistant", "result"]);
  });
});
