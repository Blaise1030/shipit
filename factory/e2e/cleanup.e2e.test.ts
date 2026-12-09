import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const MARKER = "<!-- shipit-factory:worktree-kept -->";
const pr = (n: number, state: "MERGED" | "CLOSED") => [{ url: `https://github.com/acme/widget/pull/${n}`, state }];

describe("worktrees go away after the PR is done", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  it("removes and prunes merged and closed PRs' worktrees, comments on the closed one, and keeps a dirty one with one marker comment", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `repos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    const root = join(h.home, ".shipit", "worktrees", "acme-widget");
    const wt = (n: number) => join(root, `issue-${n}`);
    for (const n of [11, 12, 13, 99]) expect(h.exec("git", ["worktree", "add", "-q", "--detach", wt(n), "main"]).code).toBe(0);
    // A worktree whose folder someone deleted by hand: only `git worktree prune` clears its entry.
    rmSync(wt(99), { recursive: true, force: true });
    // Work nobody committed: the factory must not throw it away.
    writeFileSync(join(wt(13), "notes.md"), "unsaved\n");

    h.setIssues([
      // A merged PR closes its issue, so the factory must look at closed issues too.
      { repo: "acme/widget", number: 11, title: "merged", state: "CLOSED", labels: ["factory:in-review"], prs: pr(21, "MERGED") },
      { repo: "acme/widget", number: 12, title: "closed", labels: ["factory:in-review"], prs: pr(22, "CLOSED") },
      { repo: "acme/widget", number: 13, title: "dirty", state: "CLOSED", labels: ["factory:in-review"], prs: pr(23, "MERGED") },
    ]);

    for (let poll = 1; poll <= 2; poll++) {
      const out = h.run(["start", "--max-polls", "1"]);
      expect(out.stderr).toBe("");
      expect(out.code).toBe(0);
    }

    // Merged and closed: worktree gone, in-review off, and git no longer lists it (nor the stale one).
    expect(existsSync(wt(11))).toBe(false);
    expect(existsSync(wt(12))).toBe(false);
    const listed = h.exec("git", ["worktree", "list", "--porcelain"]).stdout;
    expect(listed.match(/^worktree .*$/gm)).toEqual([`worktree ${h.repo}`, `worktree ${wt(13)}`]);
    const [merged, closed, dirty] = h.issues();
    expect(merged!.labels).toEqual([]);
    expect(merged!.comments ?? []).toEqual([]);
    expect(closed!.labels).toEqual([]);
    expect(closed!.comments).toEqual(["PR closed without merge; worktree removed. Add factory:ready to try again."]);

    // Dirty: kept with its work, still in review, and one comment naming the path across both polls.
    expect(existsSync(join(wt(13), "notes.md"))).toBe(true);
    expect(dirty!.labels).toEqual(["factory:in-review"]);
    expect(dirty!.comments).toHaveLength(1);
    expect(dirty!.comments![0]).toContain(wt(13));
    expect(dirty!.comments![0]).toContain(MARKER);
  });

  it("goes by an issue's open PR, then its merged one, whatever order GitHub lists them in, when an earlier PR was closed (a retry)", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `repos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    const wt = (n: number) => join(h.home, ".shipit", "worktrees", "acme-widget", `issue-${n}`);
    for (const n of [14, 15]) expect(h.exec("git", ["worktree", "add", "-q", "--detach", wt(n), "main"]).code).toBe(0);
    const url = (n: number) => `https://github.com/acme/widget/pull/${n}`;
    h.setIssues([
      { repo: "acme/widget", number: 14, title: "retry in review", labels: ["factory:in-review"], prs: [{ url: url(34), state: "OPEN" }, { url: url(24), state: "CLOSED" }] },
      { repo: "acme/widget", number: 15, title: "retry merged", state: "CLOSED", labels: ["factory:in-review"], prs: [{ url: url(25), state: "CLOSED" }, { url: url(35), state: "MERGED" }] },
    ]);

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);

    const [inReview, merged] = h.issues();
    expect(existsSync(wt(14))).toBe(true);
    expect(inReview!.labels).toEqual(["factory:in-review"]);
    expect(inReview!.comments ?? []).toEqual([]);
    expect(existsSync(wt(15))).toBe(false);
    expect(merged!.labels).toEqual([]);
    expect(merged!.comments ?? []).toEqual([]);
  });
});
