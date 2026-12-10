import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const READY = "factory:ready";
const TRACKING = "factory:tracking";
const IN_REVIEW = "factory:in-review";
const SLICE = "<!-- shipit-factory:slice -->";

describe("waiting slices start when their blockers close", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  const prompts = () => h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!);
  const issue = (n: number) => h.issues().find((i) => i.number === n)!;
  const start = () => {
    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);
  };

  it("readies #9 once #8 closes, leaves #10 waiting on #9, never runs #7, and closes #7 with its worktree once every slice closes", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `concurrency: 3\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    // The parent's worktree, left by its spec and plan runs (spec § Approach).
    const parentWorktree = join(h.home, ".shipit", "worktrees", "acme-widget", "issue-7");
    expect(h.exec("git", ["worktree", "add", "-q", "--detach", parentWorktree, "main"]).code).toBe(0);

    const slice = (number: number, blockedBy: string | null, state: "OPEN" | "CLOSED" = "OPEN") => ({
      repo: "acme/widget", number, title: `Slice ${number - 7}`, parent: 7, state, labels: [] as string[],
      body: `## Slice ${number - 7}\n\nDo the thing.\n\n${blockedBy === null ? "" : `Blocked by: ${blockedBy}\n`}${SLICE}`,
    });
    h.setIssues([
      { repo: "acme/widget", number: 7, title: "Dark mode", createdAt: "2026-12-01T00:00:00Z", labels: [TRACKING] },
      slice(8, null, "CLOSED"),
      slice(9, "#8"),
      slice(10, "#8, #9"),
    ]);
    h.setClaude({ result: "DONE: PR https://github.com/acme/widget/pull/30" }, 9);

    // F8.1, F8.2, F8.4: #9's only blocker is closed, so it gets ready and part 1 builds it; #10 waits; #7 never runs.
    start();
    expect(prompts().map((p) => p.split("\n")[0])).toEqual(["/buildkit #9"]);
    expect(issue(9).labels).toEqual([IN_REVIEW]);
    expect(issue(10).labels).toEqual([]);
    expect(issue(7).labels).toEqual([TRACKING]);
    expect(issue(7).state ?? "OPEN").toBe("OPEN");
    expect(issue(7).comments ?? []).toEqual([]);
    expect(existsSync(parentWorktree)).toBe(true);

    // F8.3: #9 and #10 merge (closing them); the next poll closes #7 with a comment listing its slices, and removes its worktree.
    h.setIssues(h.issues().map((i) => (i.number === 9 || i.number === 10 ? { ...i, state: "CLOSED" as const } : i)));
    start();
    expect(prompts()).toHaveLength(1);
    expect(issue(7).state).toBe("CLOSED");
    expect(issue(7).comments).toHaveLength(1);
    for (const n of [8, 9, 10]) expect(issue(7).comments![0]).toContain(`#${n}`);
    expect(existsSync(parentWorktree)).toBe(false);
    expect(h.exec("git", ["worktree", "list", "--porcelain"]).stdout).not.toContain("issue-7");
  });
});
