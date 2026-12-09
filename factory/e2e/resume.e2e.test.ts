import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const DONE = "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only";

describe("a blocked issue made ready again, and a restart, resume in the same worktree", () => {
  let h: Harness;
  beforeEach(() => {
    h = createHarness();
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `repos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    h.setClaude({ result: DONE });
  });
  afterEach(() => h.cleanup());

  const worktreeOf = (n: number) => join(h.home, ".shipit", "worktrees", "acme-widget", `issue-${n}`);
  const git = (args: string[]) => {
    const out = h.exec("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args]);
    expect(out.code, out.stderr).toBe(0);
    return out.stdout.trim();
  };
  /** A worktree a past run left behind: made from the clone, holding one local commit. */
  const leftBehind = (n: number): string => {
    const path = worktreeOf(n);
    git(["-C", h.repo, "worktree", "add", "-q", "--detach", path]);
    writeFileSync(join(path, "work.txt"), "half done\n");
    git(["-C", path, "add", "work.txt"]);
    git(["-C", path, "commit", "-q", "-m", "work in progress"]);
    return git(["-C", path, "rev-parse", "HEAD"]);
  };
  const claudeRunsFor = (n: number) =>
    h.calls("claude").filter((c) => new RegExp(`^/buildkit #${n}\\b`).test(c.argv[c.argv.indexOf("-p") + 1] ?? ""));

  it("runs a blocked issue given ready again in its existing worktree, keeping its commit", () => {
    const commit = leftBehind(1);
    h.setIssues([{ repo: "acme/widget", number: 1, title: "Blocked once", labels: ["factory:blocked", "factory:ready"] }]);

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code, out.stderr).toBe(0);

    expect(claudeRunsFor(1).map((c) => c.cwd)).toEqual([worktreeOf(1)]);
    expect(git(["-C", worktreeOf(1), "rev-parse", "HEAD"])).toBe(commit);
    expect(h.issues()[0]!.labels).toEqual(["factory:in-review"]);
  });

  it("on start, runs again an issue left building with no run, in its existing worktree", () => {
    const commit = leftBehind(2);
    h.setIssues([{ repo: "acme/widget", number: 2, title: "Was running", labels: ["factory:building"] }]);

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code, out.stderr).toBe(0);

    expect(claudeRunsFor(2).map((c) => c.cwd)).toEqual([worktreeOf(2)]);
    expect(git(["-C", worktreeOf(2), "rev-parse", "HEAD"])).toBe(commit);
    expect(h.issues()[0]!.labels).toEqual(["factory:in-review"]);
  });

  it("blocks, without running claude, an issue whose worktree path holds a directory that isn't a worktree of the repo", () => {
    mkdirSync(worktreeOf(3), { recursive: true });
    writeFileSync(join(worktreeOf(3), "stray.txt"), "not git\n");
    h.setIssues([{ repo: "acme/widget", number: 3, title: "Stray dir", labels: ["factory:ready"] }]);

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code, out.stderr).toBe(0);

    expect(h.calls("claude")).toEqual([]);
    const [issue] = h.issues();
    expect(issue!.labels).toEqual(["factory:blocked"]);
    expect(issue!.comments).toHaveLength(1);
    expect(issue!.comments![0]).toContain(worktreeOf(3));
    expect(issue!.comments![0]).toMatch(/isn't a git worktree of/);
  });
});
