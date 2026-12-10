// The Repos tab's server side (docs/specs/2026-12-10-factory-repos.md): the repos shipit.yml watches, your
// other GitHub repos, and adding one. Adding goes through settings.ts's readSettings and writeSettings (so
// the file's comments stay and the result is validated); both are synchronous, so no other request runs
// between a read and its write and no lock is needed. gh runs only through github.ts; `git` runs here, in
// `cloneOrigin`, with a fixed argv and no shell.
import { execFile } from "node:child_process";
import { accessSync, constants, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { expandHome, isMap } from "./config.ts";
import { REPO_LIST_LIMIT, type RepoCatalog } from "./github.ts";
import type { Factory } from "./poll.ts";
import { checkRepo, createRepoLabels, describeState, keepState, keptState } from "./repoHealth.ts";
import { busyRepos, readSettings, writeSettings } from "./settings.ts";

const run = promisify(execFile);

/**
 * A watched repo as the Repos tab and New request show it. `state`: what its last health check said, null before any
 * check. `live`: the running factory has loaded it (at a poll start), so a request for it is accepted (repos F1.5).
 */
export interface WatchedRepo { github: string; path: string; state: string | null; live: boolean }

/** One of your other GitHub repos: `pushedAt` is ISO 8601. */
export interface ListedRepo { github: string; pushedAt: string }

export interface Reply { status: number; body: unknown }

/** config.ts's repo-name pattern; `isRepoName` also refuses a leading `-`, so no value passing it can be read by gh as a flag. */
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const OWNER = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;
const NAME = "[A-Za-z0-9_.-]+";
const ORIGIN_URLS = [
  new RegExp(`^https?://(?:[^@/]+@)?github\\.com/(${NAME})/(${NAME}?)(?:\\.git)?/?$`, "i"),
  new RegExp(`^(?:ssh://)?git@github\\.com[:/](${NAME})/(${NAME}?)(?:\\.git)?/?$`, "i"),
];

/** Whether `s` has the shape of an `owner/name` (no value matching it can be read by gh as a flag). */
export const isRepoName = (s: string): boolean => REPO_NAME.test(s) && !s.startsWith("-");

const lower = (s: string) => s.toLowerCase();

/** The factory's GitHub repo listing; only a factory made without one (a test's) lacks it. */
export function catalogOf(f: Pick<Factory, "catalog">): RepoCatalog {
  if (f.catalog === undefined) throw new Error("this factory has no GitHub repo listing");
  return f.catalog;
}

/** F2.3: the `owner/name` (lower case) a GitHub clone URL names (https or ssh, with or without `.git`), else null. */
export function parseOrigin(url: string): string | null {
  for (const pattern of ORIGIN_URLS) {
    const m = pattern.exec(url.trim());
    if (m) return lower(`${m[1]}/${m[2]}`);
  }
  return null;
}

/**
 * F2.3: the repo (`owner/name`, lower case) the clone at `path` came from: `git -C <path> config --get remote.origin.url`
 * (the raw setting, so a `url.*.insteadOf` rewrite doesn't change it), or null when it has none, isn't a GitHub URL,
 * or git can't read the folder within 2 seconds.
 */
export async function cloneOrigin(path: string): Promise<string | null> {
  try {
    const { stdout } = await run("git", ["-C", path, "config", "--get", "remote.origin.url"], { timeout: 2000, maxBuffer: 64 * 1024 });
    return parseOrigin(stdout);
  } catch {
    return null;
  }
}

/**
 * Whether `path` is its git clone's own top level (`git -C <path> rev-parse --show-toplevel`, fixed argv, 2-second
 * timeout), comparing real paths so a symlinked folder (macOS's /tmp) still matches. `git config` finds the origin of
 * the repo enclosing a subfolder, so without this a folder inside a clone would pass `cloneOrigin`.
 */
export async function isCloneRoot(path: string): Promise<boolean> {
  try {
    const { stdout } = await run("git", ["-C", path, "rev-parse", "--show-toplevel"], { timeout: 2000, maxBuffer: 64 * 1024 });
    return realpathSync(stdout.trim()) === realpathSync(path);
  } catch {
    return false;
  }
}

/**
 * F1.2, F1.4: the repos the `gh` login and its organisations own that aren't in `watched`, archived ones left
 * out, most recently pushed first. `truncated`: some owner's list hit gh's limit, so it may hold more. A gh
 * failure rejects with its message.
 */
export async function listGithubRepos(github: Pick<RepoCatalog, "listOwners" | "listRepos">, watched: string[]): Promise<{ repos: ListedRepo[]; truncated: boolean }> {
  const owners = (await github.listOwners()).filter((o) => OWNER.test(o));
  const skip = new Set(watched.map(lower));
  const found = new Map<string, ListedRepo>();
  let truncated = false;
  // A few owners at a time: an account in many organisations shouldn't start them all at once.
  for (let i = 0; i < owners.length; i += 4) {
    const lists = await Promise.all(owners.slice(i, i + 4).map((o) => github.listRepos(o)));
    for (const list of lists) {
      if (list.length >= REPO_LIST_LIMIT) truncated = true;
      for (const r of list) if (!r.archived && !skip.has(lower(r.github))) found.set(lower(r.github), { github: r.github, pushedAt: r.pushedAt });
    }
  }
  return { repos: [...found.values()].sort((a, b) => (a.pushedAt < b.pushedAt ? 1 : a.pushedAt > b.pushedAt ? -1 : 0)), truncated };
}

/** F1.1: each repo in shipit.yml, sorted by `owner/name`, with its state from the last health check. No gh. */
export function watchedRepos(f: Factory): WatchedRepo[] {
  if (f.configPath === undefined) return [];
  const loaded = new Set(f.config.repos.map((r) => lower(r.github)));
  return readSettings(f.configPath).repos
    .map((r): WatchedRepo => {
      const kept = keptState(f, r.github);
      return { github: r.github, path: r.path, state: kept === undefined ? null : describeState(kept), live: loaded.has(lower(r.github)) };
    })
    .sort((a, b) => (lower(a.github) < lower(b.github) ? -1 : lower(a.github) > lower(b.github) ? 1 : 0));
}

/** F2.2: the most clone folders a search returns, the most folders it looks at, and the most `git` calls it runs at once. */
export const MAX_CLONES = 3;
export const MAX_FOLDERS = 100;
export const GIT_AT_ONCE = 8;

/** What one folder of a search is asked: the repo (lower case) it is the own top level of a clone of, else null. */
export type CloneProbe = (folder: string) => Promise<string | null>;

const cloneProbe: CloneProbe = async (folder) => ((await isCloneRoot(folder)) ? cloneOrigin(folder) : null);

/**
 * F2.2: the folders that are clones of `github`, looked for only one level inside the parent folders of the watched
 * repos' paths and `<home>/Developer`: at most 100 folders looked at, 8 probed at a time, at most 3 returned. Only
 * a match is returned, so the browser never learns of any other folder.
 */
export async function findClones(f: Pick<Factory, "configPath">, github: string, probe: CloneProbe = cloneProbe, home: string = homedir()): Promise<string[]> {
  // The watched repos' parents first, then ~/Developer; never your home folder or the root itself, which a repo
  // sitting directly in one would otherwise make a search place (Documents, Library, ...).
  const parents = new Set<string>();
  if (f.configPath !== undefined) for (const r of readSettings(f.configPath).repos) parents.add(dirname(resolve(expandHome(r.path))));
  parents.delete(resolve(home));
  parents.delete(resolve("/"));
  parents.add(join(home, "Developer"));
  const lists: string[][] = [];
  for (const parent of parents) {
    try {
      // A symlink may point at a clone: the probe decides.
      lists.push(readdirSync(parent, { withFileTypes: true }).filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith(".")).map((e) => join(parent, e.name)).sort());
    } catch {
      continue;
    }
  }
  // One folder from each place in turn, so a big place can't use the whole budget of 100.
  const folders: string[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) folders.push(l[i]!);
  const queue = folders.slice(0, MAX_FOLDERS);
  const found = new Set<string>();
  const want = lower(github);
  const worker = async () => {
    for (let folder = queue.shift(); folder !== undefined; folder = queue.shift()) {
      if (found.size >= MAX_CLONES) return;
      if ((await probe(folder)) === want) found.add(folder);
    }
  };
  await Promise.all(Array.from({ length: GIT_AT_ONCE }, worker));
  return [...found].sort().slice(0, MAX_CLONES);
}

const bad = (field: "github" | "path", message: string): Reply => ({ status: 400, body: { field, error: `${field}: ${message}` } });

/** Whether `path` is an absolute, existing, readable folder. */
function folderError(path: unknown): string | null {
  if (typeof path !== "string" || path === "" || path.includes("\0")) return "must be the folder's absolute path";
  if (!isAbsolute(path)) return "must be an absolute path";
  try {
    if (!statSync(path).isDirectory()) return "must be a folder";
    accessSync(path, constants.R_OK);
  } catch {
    return "must be an existing folder you can read";
  }
  return null;
}

/**
 * F2.4, F2.5: POST /api/repos. Checks in order the `owner/name` shape, `gh repo view`, not already watched, the
 * folder, and its `origin`; the first failure answers 400 naming the field (502 with gh's message when gh itself
 * failed) and leaves shipit.yml alone. A pass writes the repo, answers 201, and runs `checkRepo` for it at once,
 * keeping the structured state (F2.5a). The running config is not touched: the repo is live from the next poll (F2.5b).
 */
export async function addRepo(f: Factory, body: unknown): Promise<Reply> {
  if (f.configPath === undefined) return { status: 404, body: { error: "no shipit.yml" } };
  const file = f.configPath;
  const { github, path: given } = isMap(body) ? body : { github: undefined, path: undefined };
  if (typeof github !== "string" || !REPO_NAME.test(github) || github.startsWith("-")) return bad("github", "must be owner/name");
  try {
    if (!(await catalogOf(f).repoExists(github))) return bad("github", `${github} wasn't found on GitHub`);
  } catch (err) {
    return { status: 502, body: { error: (err as Error).message } };
  }
  const watched = () => readSettings(file).repos.some((r) => lower(r.github) === lower(github));
  if (watched()) return bad("github", `${github} is already watched`);
  const why = folderError(given);
  if (why !== null) return bad("path", why);
  const path = resolve(given as string);
  const origin = await cloneOrigin(path);
  if (origin !== lower(github)) return bad("path", `the folder's origin is ${origin ?? "not a GitHub repo"}, not ${github}`);
  if (!(await isCloneRoot(path))) return bad("path", "the folder must be the clone's own top level, not a folder inside it");

  // Read, check and write with no await between them: a request that added the same repo meanwhile is seen here.
  if (watched()) return bad("github", `${github} is already watched`);
  const settings = readSettings(file);
  const saved = writeSettings(file, { ...settings, repos: [...settings.repos, { github, path }] }, busyRepos(f));
  if (!saved.ok) {
    const first = saved.errors[0]!;
    return bad(/path$/.test(first.path) ? "path" : "github", first.message);
  }
  f.log(`Repos: added ${github} (${path}) to ${file}`);
  const state = await checkRepo({ github, path }, f.config.labels, f);
  keepState(f, github, state);
  return { status: 201, body: { github, path, state: describeState(state), live: f.config.repos.some((r) => lower(r.github) === lower(github)) } satisfies WatchedRepo };
}

/**
 * F2.6: POST /api/repos/labels `{ github }`. For a watched repo whose fresh health check says labels are missing, creates
 * those labels (this repo's only, through `createRepoLabels`), then checks it again and keeps the new state. 400 naming
 * `github` when it isn't a watched `owner/name`, 409 when nothing is missing, 502 with gh's message when gh fails.
 */
export async function createLabelsFor(f: Factory, body: unknown): Promise<Reply> {
  if (f.configPath === undefined) return { status: 404, body: { error: "no shipit.yml" } };
  const github = isMap(body) ? body.github : undefined;
  if (typeof github !== "string" || !REPO_NAME.test(github) || github.startsWith("-")) return bad("github", "must be owner/name");
  const repo = readSettings(f.configPath).repos.find((r) => lower(r.github) === lower(github));
  if (repo === undefined) return bad("github", `${github} isn't watched`);
  const before = await checkRepo(repo, f.config.labels, f);
  keepState(f, repo.github, before);
  if (before.kind !== "missingLabels") return { status: 409, body: { error: `${repo.github} has no missing labels (${describeState(before)})`, state: describeState(before) } };
  const created: string[] = [];
  let failure: string | null = null;
  try {
    await createRepoLabels(repo.github, f.config.labels, f.github, (name) => created.push(name));
  } catch (err) {
    failure = (err as Error).message.split("\n")[0]!;
  }
  if (created.length) f.log(`Repos: created ${created.join(", ")} in ${repo.github}`);
  // Check again even after a failure: the labels made before it are on GitHub, so the row must drop them.
  const after = await checkRepo(repo, f.config.labels, f);
  keepState(f, repo.github, after);
  if (failure !== null) return { status: 502, body: { error: failure, created, state: describeState(after) } };
  return { status: 200, body: { github: repo.github, created, state: describeState(after) } };
}

/**
 * F3.1, F3.2: DELETE /api/repos/<owner>/<name>. A malformed name answers 400, a repo that isn't watched 404, one
 * with a building or in-review issue or a claimed or active run as of the last poll 409 with the reason; each
 * leaves shipit.yml alone. Otherwise the repo is removed through the same synchronous read and write as an add
 * (no await between them) and the answer is 200. The running config is not touched: the next poll skips the repo.
 * Its issues, labels and worktrees are left as they are.
 */
export function removeRepo(f: Factory, github: string): Reply {
  if (!REPO_NAME.test(github) || github.startsWith("-")) return bad("github", "must be owner/name");
  if (f.configPath === undefined) return { status: 404, body: { error: "no shipit.yml" } };
  const settings = readSettings(f.configPath);
  if (!settings.repos.some((r) => lower(r.github) === lower(github))) return { status: 404, body: { error: `${github} isn't watched` } };
  const busy = busyRepos(f).find((r) => lower(r) === lower(github));
  if (busy !== undefined) return { status: 409, body: { error: `${busy} has running or in-review issues; stop watching it when they're done` } };
  const saved = writeSettings(f.configPath, { ...settings, repos: settings.repos.filter((r) => lower(r.github) !== lower(github)) }, []);
  if (!saved.ok) return { status: 400, body: { error: saved.errors[0]!.message } };
  f.log(`Repos: stopped watching ${github} in ${f.configPath}`);
  return { status: 200, body: { github } };
}
