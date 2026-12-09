import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NotAWorktreeError, ensureWorktree, fetchDefaultTip, oneAtATimeIn, readAtCommit } from "./worktree.ts";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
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

    // Work in the worktree, committed or not, survives a later run, even after origin moves again.
    const local = commit(path, "work-in-progress");
    writeFileSync(join(path, "a"), "edited");
    writeFileSync(join(path, "untracked"), "new");
    commit(other, "c");
    git(other, ["push", "-q", "origin", "trunk"]);
    expect(await ensureWorktree(clone, path, await fetchDefaultTip(clone))).toBe("reused");
    expect(git(path, ["rev-parse", "HEAD"])).toBe(local);
    expect(existsSync(join(path, "work-in-progress"))).toBe(true);
    expect(git(path, ["status", "--porcelain"]).split("\n").map((l) => l.trim()).sort()).toEqual(["?? untracked", "M a"]);
  });

  it("runs git in a clone one command at a time: a worktree add and a fetch wait for the clone's running command", async () => {
    // Hold the clone's turn, as a fetch in flight would.
    let release!: () => void;
    const held = oneAtATimeIn(clone, () => new Promise<void>((r) => { release = r; }));
    const tip = git(clone, ["rev-parse", "HEAD"]);
    const settled: string[] = [];
    const adding = ensureWorktree(clone, join(root, "worktrees", "acme-widget", "issue-8"), tip).finally(() => settled.push("add"));
    const fetching = fetchDefaultTip(clone).finally(() => settled.push("fetch"));
    // Another clone isn't held up: by the time its add is done, the held clone's git would have run.
    expect(await ensureWorktree(other, join(root, "worktrees", "other", "issue-8"), tip)).toBe("created");
    expect(await fetchDefaultTip(other)).toBe(tip);
    expect(settled).toEqual([]);
    release();
    await held;
    expect(await adding).toBe("created");
    expect(await fetching).toBe(tip);
    expect(settled).toEqual(["add", "fetch"]);
  });

  it("refuses to reuse a directory at the path that isn't a git worktree of the clone", async () => {
    const tip = git(clone, ["rev-parse", "HEAD"]);
    const plain = join(root, "worktrees", "acme-widget", "issue-9");
    mkdirSync(plain, { recursive: true });
    await expect(ensureWorktree(clone, plain, tip)).rejects.toThrow(NotAWorktreeError);
    await expect(ensureWorktree(clone, plain, tip)).rejects.toThrow(`${plain} exists but isn't a git worktree of ${clone}`);

    // A worktree, but of another clone, is refused too; one of this clone is still reused.
    const foreign = join(root, "worktrees", "acme-widget", "issue-10");
    git(other, ["worktree", "add", "-q", "--detach", foreign]);
    await expect(ensureWorktree(clone, foreign, tip)).rejects.toThrow(NotAWorktreeError);
    // The clone's own checkout is listed by `git worktree list`, but it's no run's worktree.
    await expect(ensureWorktree(clone, clone, tip)).rejects.toThrow(NotAWorktreeError);
    const mine = join(root, "worktrees", "acme-widget", "issue-11");
    expect(await ensureWorktree(clone, mine, tip)).toBe("created");
    expect(await ensureWorktree(clone, mine, tip)).toBe("reused");
  });

  it("refuses a registered worktree path whose directory was deleted and replaced by something else", async () => {
    const tip = git(clone, ["rev-parse", "HEAD"]);
    // Deleted by hand without `git worktree remove`: git still lists the path until a prune.
    const plain = join(root, "worktrees", "acme-widget", "issue-12");
    expect(await ensureWorktree(clone, plain, tip)).toBe("created");
    rmSync(plain, { recursive: true, force: true });
    mkdirSync(plain);
    await expect(ensureWorktree(clone, plain, tip)).rejects.toThrow(NotAWorktreeError);

    const cloned = join(root, "worktrees", "acme-widget", "issue-13");
    expect(await ensureWorktree(clone, cloned, tip)).toBe("created");
    rmSync(cloned, { recursive: true, force: true });
    git(root, ["clone", "-q", join(root, "origin.git"), cloned]);
    await expect(ensureWorktree(clone, cloned, tip)).rejects.toThrow(NotAWorktreeError);
  });
});

describe("readAtCommit", () => {
  let repo: string;
  beforeEach(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), "factory-read-")));
    git(repo, ["init", "-q", "-b", "main"]);
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("reads a file as it is at the commit, not the checkout, and null when the commit lacks it", async () => {
    const first = commit(repo, "AGENTS.md");
    writeFileSync(join(repo, "AGENTS.md"), "edited, not committed");
    expect(await readAtCommit(repo, first, "AGENTS.md")).toBe("AGENTS.md");
    expect(await readAtCommit(repo, first, "CLAUDE.md")).toBeNull();
    expect(await readAtCommit(repo, first, "docs/missing.md")).toBeNull();
  });
});
