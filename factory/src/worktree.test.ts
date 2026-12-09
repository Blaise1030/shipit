import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureWorktree, fetchDefaultTip } from "./worktree.ts";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_DIR: undefined, GIT_WORK_TREE: undefined },
  }).trim();
}

function commit(repo: string, file: string): string {
  writeFileSync(join(repo, file), file);
  git(repo, ["add", file]);
  git(repo, ["commit", "-q", "-m", file]);
  return git(repo, ["rev-parse", "HEAD"]);
}

describe("worktrees", () => {
  let root: string, clone: string, other: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "factory-worktree-")));
    const origin = join(root, "origin.git");
    clone = join(root, "clone");
    other = join(root, "other");
    git(root, ["init", "-q", "--bare", "-b", "trunk", origin]);
    mkdirSync(clone);
    git(clone, ["init", "-q", "-b", "trunk"]);
    commit(clone, "a");
    git(clone, ["remote", "add", "origin", origin]);
    git(clone, ["push", "-q", "-u", "origin", "trunk"]);
    git(root, ["clone", "-q", origin, other]);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("adds a detached worktree at the default branch's freshly fetched tip, and reuses an existing one unchanged", async () => {
    // origin moves ahead of the clone: the worktree must start from origin's tip, not the clone's.
    const tip = commit(other, "b");
    git(other, ["push", "-q", "origin", "trunk"]);
    const path = join(root, "worktrees", "acme-widget", "issue-7");

    const fetched = await fetchDefaultTip(clone);
    expect(fetched).toBe(tip);
    expect(await ensureWorktree(clone, path, fetched)).toBe("created");
    expect(git(path, ["rev-parse", "HEAD"])).toBe(tip);
    expect(() => git(path, ["symbolic-ref", "-q", "HEAD"])).toThrow(); // detached

    // Work in the worktree survives a later run, even after origin moves again.
    const local = commit(path, "work-in-progress");
    commit(other, "c");
    git(other, ["push", "-q", "origin", "trunk"]);
    expect(await ensureWorktree(clone, path, await fetchDefaultTip(clone))).toBe("reused");
    expect(git(path, ["rev-parse", "HEAD"])).toBe(local);
    expect(existsSync(join(path, "work-in-progress"))).toBe(true);
  });
});
