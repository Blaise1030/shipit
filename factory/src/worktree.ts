// Git worktrees for runs: one per issue, under <worktreeRoot>/<owner>-<repo>/issue-<n>.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Git in `clone`, ignoring any GIT_DIR or GIT_WORK_TREE the factory was started with. */
async function git(clone: string, args: string[]): Promise<string> {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[key];
  const { stdout } = await run("git", ["-C", clone, ...args], { env });
  return stdout.trim();
}

/** Fetches origin's default branch and returns the commit it points at. */
export async function fetchDefaultTip(clone: string): Promise<string> {
  // "ref: refs/heads/<branch>\tHEAD" names the branch origin's HEAD points at.
  const symref = await git(clone, ["ls-remote", "--symref", "origin", "HEAD"]);
  const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(symref)?.[1];
  if (!branch) throw new Error(`${clone}: can't tell origin's default branch`);
  await git(clone, ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  return git(clone, ["rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`]);
}

/** Adds a worktree at `path` detached at `commit`, unless one is already there. */
export async function ensureWorktree(clone: string, path: string, commit: string): Promise<"created" | "reused"> {
  if (existsSync(path)) return "reused";
  mkdirSync(dirname(path), { recursive: true });
  await git(clone, ["worktree", "add", "--quiet", "--detach", path, commit]);
  return "created";
}
