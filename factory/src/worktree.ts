// Git worktrees for runs: one per issue, under <worktreeRoot>/<owner>-<repo>/issue-<n>.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

// The last task queued in each clone. Runs in one repo share its clone's .git, so its
// fetches and worktree adds, removes and prunes take turns rather than race for its locks.
const turns = new Map<string, Promise<unknown>>();

/** Runs `task` once every task queued before it in `clone` has settled. */
export function oneAtATimeIn<T>(clone: string, task: () => Promise<T>): Promise<T> {
  const prev = turns.get(clone) ?? Promise.resolve();
  const mine = prev.then(task, task);
  const settled = mine.catch(() => {});
  turns.set(clone, settled);
  void settled.then(() => { if (turns.get(clone) === settled) turns.delete(clone); });
  return mine;
}

/** Git in `clone`, one command at a time, ignoring any GIT_DIR or GIT_WORK_TREE the factory was started with. */
function git(clone: string, args: string[]): Promise<string> {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[key];
  return oneAtATimeIn(clone, async () => (await run("git", ["-C", clone, ...args], { env })).stdout.trim());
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

/** Something other than this clone's worktree is at a run's worktree path: running there could lose or leak work. */
export class NotAWorktreeError extends Error {
  constructor(path: string, clone: string) {
    super(`${path} exists but isn't a git worktree of ${clone}`);
    this.name = "NotAWorktreeError";
  }
}

/**
 * Adds a worktree at `path` detached at `commit`, unless one of `clone`'s worktrees is
 * already there. Anything else at `path` throws NotAWorktreeError.
 */
export async function ensureWorktree(clone: string, path: string, commit: string): Promise<"created" | "reused"> {
  if (existsSync(path)) {
    if (await isLinkedWorktreeOf(clone, path)) return "reused";
    throw new NotAWorktreeError(path, clone);
  }
  mkdirSync(dirname(path), { recursive: true });
  await git(clone, ["worktree", "add", "--quiet", "--detach", path, commit]);
  return "created";
}

/** Whether the worktree at `path` has uncommitted changes (untracked files count) or commits on no remote. */
export async function hasUnsavedWork(path: string): Promise<boolean> {
  if ((await git(path, ["status", "--porcelain"])) !== "") return true;
  return (await git(path, ["rev-list", "--max-count=1", "HEAD", "--not", "--remotes"])) !== "";
}

/** Removes the worktree at `path`, if it's there, then prunes `clone`'s stale worktree entries. */
export async function removeWorktree(clone: string, path: string): Promise<void> {
  if (existsSync(path)) await git(clone, ["worktree", "remove", path]);
  await git(clone, ["worktree", "prune"]);
}

/** Whether `path` is one of the worktrees `git worktree add` made from `clone` (not its main checkout). */
async function isLinkedWorktreeOf(clone: string, path: string): Promise<boolean> {
  // Porcelain lists the main checkout first, then each linked worktree as "worktree <path>".
  const listed = (await git(clone, ["worktree", "list", "--porcelain", "-z"])).split("\0")
    .filter((field) => field.startsWith("worktree "))
    .map((field) => field.slice("worktree ".length))
    .slice(1);
  const real = realpathSync(path);
  if (!listed.some((p) => existsSync(p) && realpathSync(p) === real)) return false;
  // A worktree deleted by hand stays listed until a prune, so whatever is there now must
  // itself be a checkout rooted at `path` that shares the clone's repository.
  const commonDir = async (dir: string) => (await git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  try {
    const top = await git(path, ["rev-parse", "--show-toplevel"]);
    return realpathSync(top) === real && realpathSync(await commonDir(path)) === realpathSync(await commonDir(clone));
  } catch {
    return false; // not inside any repository
  }
}

/** A file's text (trimmed) at `commit` in `clone`, or null when the commit has no such file. */
export async function readAtCommit(clone: string, commit: string, path: string): Promise<string | null> {
  // ls-tree first, so a missing file is null while any other git failure still throws.
  // Literal pathspecs: a path from a markdown link is a name, never a glob.
  if (!(await git(clone, ["--literal-pathspecs", "ls-tree", "--name-only", commit, "--", path]))) return null;
  return git(clone, ["cat-file", "blob", `${commit}:${path}`]);
}
