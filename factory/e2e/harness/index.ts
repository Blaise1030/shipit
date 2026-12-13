// End-to-end harness for shipit-factory: a temp git repo with a bare `origin`,
// fake `gh` and `claude` first on PATH, and `shipit-factory` linked the way
// `npm link` would. Every fake records each call to <root>/calls/<name>.jsonl.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = resolve(fileURLToPath(import.meta.url), "../../..");

/** The file package.json's `bin` names for shipit-factory: the one `npm link` puts on PATH. */
function cliFromPackageBin(): string {
  const pkg = JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8")) as { bin?: Record<string, string> };
  const target = pkg.bin?.["shipit-factory"];
  if (!target) throw new Error("package.json has no bin entry for shipit-factory");
  return resolve(PACKAGE_DIR, target);
}

export interface Call { argv: string[]; cwd: string }
export interface RunOutput { code: number | null; stdout: string; stderr: string }
/** A running `shipit-factory`: awaited, it is its output once it ends. */
export interface Started extends Promise<RunOutput> {
  /** The URL from its `UI:` line; rejects if it ends without one. */
  ui: Promise<string>;
  /** Sends SIGTERM unless it has ended, then waits for its output. */
  stop(): Promise<RunOutput>;
  /** Resolves once its stdout has a line matching `line` (with its first group, if any); rejects if it ends first. */
  waitFor(line: RegExp): Promise<string>;
}

export interface HarnessOptions {
  /** false: `shipit-factory` is a copy of this package without `ui/dist`, as an install whose UI build never ran (F1.8). */
  uiBuilt?: boolean;
}

export interface Harness {
  root: string;
  /** Local clone with one commit on `main`, pushed to `origin`. */
  repo: string;
  /** Bare repository the clone pushes to. */
  origin: string;
  /** Isolated HOME, so nothing reads or writes the real ~/.shipit. */
  home: string;
  env: NodeJS.ProcessEnv;
  /** Runs `shipit-factory <args>` from the temp repo; killed after `timeoutMs` (default 20 s). */
  run(args: string[], opts?: { timeoutMs?: number }): RunOutput;
  /**
   * Starts `shipit-factory <args>` without waiting: for tests that act while it runs. Killed after `timeoutMs` (default 20 s).
   * `env` adds variables to its environment, such as a canary the Terminal tab must not pass on to a session (F2.5).
   */
  start(args: string[], opts?: { timeoutMs?: number; env?: NodeJS.ProcessEnv }): Started;
  /**
   * Writes `~/.shipit/shipit.yml` as `yaml` with `ui: { port: 0 }` first, so each factory's UI takes a free port (F1.9).
   * `uiPort` names a port instead, for a test that needs a known one (a port in use, a restart on the same port).
   */
  writeConfig(yaml: string, opts?: { uiPort?: number }): void;
  /** Runs any command with the harness PATH and HOME, from the temp repo. */
  exec(cmd: string, args: string[], opts?: { timeoutMs?: number }): RunOutput;
  /** Calls the fake `name` received, in order. */
  calls(name: "gh" | "claude"): Call[];
  /** Replaces the issues the fake `gh` serves. */
  setIssues(issues: FakeIssue[]): void;
  /** The fake `gh`'s issues now, with any label edits applied. */
  issues(): FakeIssue[];
  /** Sets what the fake `claude` streams and how it exits; with `issue`, only for its `/buildit #<issue>` or `/shipit <phase> #<issue>` run. */
  setClaude(fixture: FakeClaude, issue?: number): void;
  /** The most fake `claude` processes alive at once so far. */
  claudePeak(): number;
  /**
   * The interactive fake `claude` sessions started so far (a `claude` run without `-p`, as the UI's Terminal tab starts one): its pid,
   * argv, folder and the whole environment it got. Such a `claude` prints `fake claude ready`, answers each line it reads with
   * `echo:<line>`, exits 0 on `exit`, and ignores SIGHUP (so only a SIGKILL ends it).
   */
  claudeSessions(): { pid: number; argv: string[]; cwd: string; env: Record<string, string> }[];
  /** Sets the labels `repo` has on the fake GitHub. A repo never set has every `factory:*` default role. */
  setRepoLabels(repo: string, names: string[]): void;
  /** The labels `repo` has on the fake GitHub now, with any `gh label create` applied. */
  repoLabels(repo: string): string[];
  /**
   * Each user's permission on `repo`, as `gh api repos/<repo>/collaborators/<user>/permission` answers.
   * A repo never set has `owner` as admin; a user not listed gets HTTP 404, like an account GitHub doesn't know.
   */
  setPermissions(repo: string, users: Record<string, string>): void;
  /**
   * What the fake `gh` knows of the logged-in account's GitHub repos (Repos tab): `gh api user` answers `factory-bot`, `gh api user/orgs`
   * answers `orgs`, `gh repo list <owner>` answers `repos[owner]` (cut to `--limit`), and `gh repo view <o/n>` succeeds for a listed repo or
   * one in `exists`, else fails like gh does for a missing repo. `listError` makes every `gh repo list` fail with that message.
   */
  setGithubRepos(github: FakeGithub): void;
  /** Makes the fake `gh issue create --attach` fail to upload any file with one of these contents (images spec F2.3). */
  failUploads(contents: Uint8Array[]): void;
  /** What `gh issue create --attach` uploaded so far: each attachment link and the bytes it holds. */
  attachments(): Record<string, Buffer>;
  /**
   * Another local clone with its own bare origin, holding `files` in one commit on `main`, pushed.
   * Returns the clone's path.
   */
  addRepo(name: string, files: Record<string, string>): string;
  cleanup(): void;
}

/** A repo as `gh repo list --json nameWithOwner,pushedAt,isArchived` lists it. */
export interface FakeListedRepo { nameWithOwner: string; pushedAt: string; isArchived?: boolean }

export interface FakeGithub {
  /** The organisations `gh api user/orgs` lists, by login. */
  orgs?: string[];
  /** `gh repo list <owner>`'s repos, by owner login. */
  repos?: Record<string, FakeListedRepo[]>;
  /** Repos `gh repo view` finds though no list shows them. */
  exists?: string[];
  /** Every `gh repo list` fails with this on stderr. */
  listError?: string;
}

/** An issue the fake `gh` serves; `gh issue edit` changes its labels in place. */
export interface FakeIssue {
  repo: string;
  number: number;
  title: string;
  body?: string;
  createdAt?: string;
  labels: string[];
  /** Defaults to OPEN; `gh issue list --state open` skips CLOSED ones. */
  state?: "OPEN" | "CLOSED";
  /** PRs linked to the issue (closing references), as `gh api graphql` returns them. */
  prs?: { url: string; state: "OPEN" | "MERGED" | "CLOSED" }[];
  /** Bodies `gh issue comment` posted, in order. */
  comments?: string[];
  /**
   * Who wrote each of `comments`, by index, as `gh issue view --json comments` answers: a comment
   * without an entry is `owner`'s; `gh issue comment` and `gh issue close --comment` record `factory-bot`.
   */
  commentAuthors?: string[];
  /** When each of `comments` was posted, by index, as `gh issue view --json comments` answers: default 2026-01-01; a comment gh posts is now. */
  commentDates?: string[];
  /**
   * The issue's label events, oldest first, as `gh api repos/<repo>/issues/<n>/events` serves them.
   * Unset: one `labeled` event by `owner` for each label it has, so its labels count as trusted.
   */
  labelEvents?: { event: "labeled" | "unlabeled"; label: string; actor: string | null }[];
  /** The issue this is a sub-issue of, in the same repo: what `gh api …/sub_issues` lists and links. */
  parent?: number;
  /** Who opened it, as `gh issue list --json author` answers: default `owner`; `gh issue create` makes `factory-bot`'s. */
  author?: string;
  /** How many of the next `gh issue edit` calls on it fail (HTTP 502), leaving its labels as they are. */
  failEdits?: number;
}

/**
 * What the fake `claude` streams: its final `result` event's text, and its exit code.
 * With `holdUntil`, it waits until that file exists before streaming; `{issue}` in the
 * path is the issue number from its `/buildit #<n>` or `/shipit <phase> #<n>` prompt, so each run can be released alone.
 */
export interface FakeClaude {
  result: string;
  exitCode?: number;
  holdUntil?: string;
  /** Issues the run adds to the fake `gh` before it ends, as a skill run creates them (shipit's questions). */
  creates?: FakeIssue[];
}

// Each fake records its call, then answers from <root>/fixtures. With no fixture it
// prints nothing and exits 0.
const RECORD = (log: string) =>
  `require("node:fs").appendFileSync(${log}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + "\\n");`;

/**
 * What `/shipit init` leaves in a repo: root agent instructions linking the SDLC doc,
 * whose Labels row names the ready and blocked labels.
 */
export function sdlcFiles(ready = "factory:ready", blocked = "factory:blocked"): Record<string, string> {
  return {
    "AGENTS.md": "# fixture\n\nRules: [docs/conventions/ai-sdlc.md](docs/conventions/ai-sdlc.md).\n",
    "docs/conventions/ai-sdlc.md": `# SDLC\n\n| Rule | Here |\n|---|---|\n| Tracker | GitHub Issues |\n| Labels | ready: \`${ready}\` · blocked: \`${blocked}\` · lanes: none |\n`,
  };
}

const DEFAULT_REPO_LABELS = [
  "factory:ready", "factory:blocked", "factory:building", "factory:in-review",
  "factory:request", "factory:spec", "factory:plan", "factory:tracking", "factory:question",
  "factory:answered", "factory:awaiting-approval", "factory:approved", "factory:changes-requested",
];

function fakeGh(log: string, state: string, labelState: string, permState: string, githubState: string, uploadState: string, attachmentsDir: string): string {
  return `#!/usr/bin/env node
${RECORD(log)}
const fs = require("node:fs");
const args = process.argv.slice(2);
const values = (name) => args.flatMap((a, i) => (a === name && i + 1 < args.length ? [args[i + 1]] : []));
// A comment gh posts is factory-bot's; the ones before it without an author are owner's.
const post = (issue, body) => {
  const before = issue.comments ?? [];
  issue.commentAuthors = [...before.map((_, n) => issue.commentAuthors?.[n] ?? "owner"), "factory-bot"];
  issue.commentDates = [...before.map((_, n) => issue.commentDates?.[n] ?? "2026-01-01T00:00:00Z"), new Date().toISOString()];
  issue.comments = [...before, body];
};
const list = (name) => values(name).flatMap((v) => v.split(",")).filter(Boolean);
const state = fs.existsSync(${state}) ? JSON.parse(fs.readFileSync(${state}, "utf8")) : { issues: [] };
const repo = values("-R")[0] ?? values("--repo")[0];
if (args[0] === "issue" && args[1] === "list") {
  const fields = list("--json");
  const wanted = list("--label");
  const wantedState = (values("--state")[0] ?? "open").toUpperCase();
  const hits = state.issues.filter((i) => (!repo || i.repo === repo) && wanted.every((l) => i.labels.includes(l)) && (wantedState === "ALL" || (i.state ?? "OPEN") === wantedState));
  if (fields.length) {
    const pick = (i) => Object.fromEntries(fields.map((f) => [f, f === "labels" ? i.labels.map((name) => ({ name })) : f === "author" ? { login: i.author ?? "owner" } : i[f] ?? ""]));
    process.stdout.write(JSON.stringify(hits.map(pick)) + "\\n");
  }
} else if (args[0] === "label" && (args[1] === "list" || args[1] === "create")) {
  const repos = fs.existsSync(${labelState}) ? JSON.parse(fs.readFileSync(${labelState}, "utf8")) : {};
  const have = repos[repo] ?? ${JSON.stringify(DEFAULT_REPO_LABELS)};
  if (args[1] === "list") {
    // Like gh: 30 labels unless --limit says otherwise.
    const limit = Number(values("--limit")[0] ?? 30);
    if (list("--json").length) process.stdout.write(JSON.stringify(have.slice(0, limit).map((name) => ({ name }))) + "\\n");
  } else {
    // gh label create <name> [flags]: the name is the first argument that isn't a flag or a flag's value.
    const name = args.slice(2).find((a, i, rest) => !a.startsWith("-") && !["-R", "--repo", "--color", "--description"].includes(rest[i - 1]));
    if (!name || have.some((l) => l.toLowerCase() === name.toLowerCase())) { process.stderr.write("fake gh: can't create label " + name + "\\n"); process.exit(1); }
    repos[repo] = [...have, name];
    fs.writeFileSync(${labelState}, JSON.stringify(repos));
  }
} else if (args[0] === "repo" && (args[1] === "list" || args[1] === "view")) {
  // The logged-in account's repos (Repos tab): a list per owner, and a view that finds a listed or known repo.
  const gh = fs.existsSync(${githubState}) ? JSON.parse(fs.readFileSync(${githubState}, "utf8")) : {};
  if (args[1] === "list") {
    if (gh.listError) { process.stderr.write(gh.listError + "\\n"); process.exit(1); }
    const limit = Number(values("--limit")[0] ?? 30);
    process.stdout.write(JSON.stringify((gh.repos?.[args[2]] ?? []).slice(0, limit)) + "\\n");
  } else {
    const known = [...Object.values(gh.repos ?? {}).flat().map((r) => r.nameWithOwner), ...(gh.exists ?? [])];
    if (!known.some((n) => n.toLowerCase() === String(args[2]).toLowerCase())) {
      process.stderr.write("GraphQL: Could not resolve to a Repository with the name '" + args[2] + "'. (repository)\\n");
      process.exit(1);
    }
    process.stdout.write(JSON.stringify({ nameWithOwner: args[2] }) + "\\n");
  }
} else if (args[0] === "issue" && args[1] === "edit") {
  const issue = state.issues.find((i) => i.repo === repo && i.number === Number(args[2]));
  if (!issue) { process.stderr.write("fake gh: no issue " + repo + "#" + args[2] + "\\n"); process.exit(1); }
  if (issue.failEdits > 0) {
    issue.failEdits -= 1;
    fs.writeFileSync(${state}, JSON.stringify(state));
    process.stderr.write("HTTP 502: Server Error\\n");
    process.exit(1);
  }
  const remove = list("--remove-label");
  issue.labels = [...new Set([...issue.labels.filter((l) => !remove.includes(l)), ...list("--add-label")])];
  fs.writeFileSync(${state}, JSON.stringify(state));
} else if (args[0] === "issue" && args[1] === "create") {
  // gh issue create -R <repo> --title <t> (--body <b> | --body-file <f>) [--attach <file>]… --label <a,b>: the next number in
  // the repo, its URL printed. Like gh 2.99+, each --attach is uploaded (its bytes kept under <fixtures>/attachments/<id>), and a
  // body reference to it, relative to the body file's folder (\`](./1.png)\`), becomes its attachment link. An upload whose bytes'
  // sha256 failUploads() named fails: its reference stays, the issue is still created, its URL printed, and gh exits 1.
  const flag = (name) => args.find((a) => a.startsWith(name + "="))?.slice(name.length + 1) ?? values(name)[0];
  const title = flag("--title");
  const bodyFile = flag("--body-file");
  let body = bodyFile === undefined ? flag("--body") : fs.readFileSync(bodyFile, "utf8");
  if (title === undefined || body === undefined) { process.stderr.write("fake gh: issue create needs --title and --body\\n"); process.exit(1); }
  const path = require("node:path");
  const crypto = require("node:crypto");
  const uploads = fs.existsSync(${uploadState}) ? JSON.parse(fs.readFileSync(${uploadState}, "utf8")) : { fail: [] };
  const failed = [];
  for (const file of values("--attach")) {
    const bytes = fs.readFileSync(file);
    const ref = "](./" + path.relative(path.dirname(bodyFile ?? process.cwd()), file) + ")";
    if (uploads.fail.includes(crypto.createHash("sha256").update(bytes).digest("hex"))) { failed.push(path.basename(file)); continue; }
    const id = crypto.randomUUID();
    fs.mkdirSync(${attachmentsDir}, { recursive: true });
    fs.writeFileSync(path.join(${attachmentsDir}, id), bytes);
    const link = "https://github.com/user-attachments/assets/" + id;
    body = body.includes(ref) ? body.replaceAll(ref, "](" + link + ")") : body + "\\n" + link + "\\n";
  }
  const number = Math.max(0, ...state.issues.filter((i) => i.repo === repo).map((i) => i.number)) + 1;
  state.issues.push({ repo, number, title, body, createdAt: new Date().toISOString(), labels: list("--label"), author: "factory-bot" });
  fs.writeFileSync(${state}, JSON.stringify(state));
  process.stdout.write("https://github.com/" + repo + "/issues/" + number + "\\n");
  if (failed.length) { process.stderr.write("failed to upload " + failed.join(", ") + "\\n"); process.exit(1); }
} else if (args[0] === "issue" && args[1] === "comment") {
  const issue = state.issues.find((i) => i.repo === repo && i.number === Number(args[2]));
  if (!issue) { process.stderr.write("fake gh: no issue " + repo + "#" + args[2] + "\\n"); process.exit(1); }
  const body = args.find((a) => a.startsWith("--body="))?.slice("--body=".length) ?? values("--body")[0];
  if (body === undefined) { process.stderr.write("fake gh: issue comment without --body\\n"); process.exit(1); }
  post(issue, body);
  fs.writeFileSync(${state}, JSON.stringify(state));
} else if (args[0] === "issue" && args[1] === "close") {
  // gh issue close <n> -R <repo> [--comment=<c>]: CLOSED, with the comment posted.
  const issue = state.issues.find((i) => i.repo === repo && i.number === Number(args[2]));
  if (!issue) { process.stderr.write("fake gh: no issue " + repo + "#" + args[2] + "\\n"); process.exit(1); }
  const comment = args.find((a) => a.startsWith("--comment="))?.slice("--comment=".length) ?? values("--comment")[0];
  if (comment !== undefined) post(issue, comment);
  issue.state = "CLOSED";
  fs.writeFileSync(${state}, JSON.stringify(state));
} else if (args[0] === "issue" && args[1] === "view") {
  const issue = state.issues.find((i) => i.repo === repo && i.number === Number(args[2]));
  if (!issue) { process.stderr.write("fake gh: no issue " + repo + "#" + args[2] + "\\n"); process.exit(1); }
  const fields = list("--json");
  // Like gh: labels as { name }, the author as { login }, the state OPEN unless it was closed.
  const field = (f) =>
    f === "comments" ? (issue.comments ?? []).map((body, n) => ({ body, author: { login: issue.commentAuthors?.[n] ?? "owner" }, createdAt: issue.commentDates?.[n] ?? "2026-01-01T00:00:00Z" }))
    : f === "labels" ? issue.labels.map((name) => ({ name }))
    : f === "author" ? { login: issue.author ?? "owner" }
    : f === "state" ? issue.state ?? "OPEN"
    : issue[f] ?? "";
  const out = Object.fromEntries(fields.map((f) => [f, field(f)]));
  process.stdout.write(JSON.stringify(out) + "\\n");
} else if (args[0] === "api" && args[1] !== "graphql") {
  // REST, like GitHub: an issue's events a page at a time (per_page, page), and a user's permission.
  const [path, search = ""] = args[1].split("?");
  const q = new URLSearchParams(search);
  const notFound = () => { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); };
  let m;
  if (path === "user") {
    // The account gh is logged in as: the factory's own user, not a collaborator by default.
    process.stdout.write(JSON.stringify({ login: "factory-bot" }) + "\\n");
  } else if (path === "user/orgs") {
    // --paginate: gh prints each page's array; the fake has one page.
    const gh = fs.existsSync(${githubState}) ? JSON.parse(fs.readFileSync(${githubState}, "utf8")) : {};
    process.stdout.write(JSON.stringify((gh.orgs ?? []).map((login) => ({ login }))) + "\\n");
  } else if ((m = /^repos\\/([^/]+\\/[^/]+)\\/issues\\/(\\d+)\\/events$/.exec(path))) {
    const issue = state.issues.find((i) => i.repo === m[1] && i.number === Number(m[2]));
    if (!issue) notFound();
    const events = (issue.labelEvents ?? issue.labels.map((label) => ({ event: "labeled", label, actor: "owner" })))
      .map((e) => ({ event: e.event, actor: e.actor === null ? null : { login: e.actor }, label: { name: e.label } }));
    const per = Math.min(Number(q.get("per_page") ?? 30), 100);
    const page = Number(q.get("page") ?? 1);
    process.stdout.write(JSON.stringify(events.slice((page - 1) * per, page * per)) + "\\n");
  } else if ((m = /^repos\\/([^/]+\\/[^/]+)\\/issues\\/(\\d+)$/.exec(path))) {
    // An issue's REST id (GitHub's database id, which the sub-issue API takes): here 100000 + its number.
    const issue = state.issues.find((i) => i.repo === m[1] && i.number === Number(m[2]));
    if (!issue) notFound();
    process.stdout.write(JSON.stringify({ id: 100000 + issue.number, number: issue.number }) + "\\n");
  } else if ((m = /^repos\\/([^/]+\\/[^/]+)\\/issues\\/(\\d+)\\/sub_issues$/.exec(path))) {
    const parent = state.issues.find((i) => i.repo === m[1] && i.number === Number(m[2]));
    if (!parent) notFound();
    const method = (values("-X")[0] ?? values("--method")[0] ?? "GET").toUpperCase();
    if (method === "POST") {
      // Links the issue whose id is sub_issue_id (sent with -F, so as an integer) under the parent.
      const id = values("-F").find((v) => v.startsWith("sub_issue_id="))?.slice("sub_issue_id=".length);
      const child = state.issues.find((i) => i.repo === m[1] && 100000 + i.number === Number(id));
      if (!child) { process.stderr.write("gh: sub_issue_id must be an issue id sent with -F (HTTP 422)\\n"); process.exit(1); }
      child.parent = parent.number;
      fs.writeFileSync(${state}, JSON.stringify(state));
      process.stdout.write(JSON.stringify({ id: 100000 + parent.number, number: parent.number }) + "\\n");
    } else {
      const subs = state.issues.filter((i) => i.repo === m[1] && i.parent === parent.number).map((i) => ({
        id: 100000 + i.number, number: i.number, title: i.title, created_at: i.createdAt, body: i.body ?? "", user: { login: i.author ?? "owner" }, repository_url: "https://api.github.com/repos/" + i.repo,
        state: (i.state ?? "OPEN").toLowerCase(), labels: i.labels.map((name) => ({ name })),
      }));
      const per = Math.min(Number(q.get("per_page") ?? 30), 100);
      const page = Number(q.get("page") ?? 1);
      process.stdout.write(JSON.stringify(subs.slice((page - 1) * per, page * per)) + "\\n");
    }
  } else if ((m = /^repos\\/([^/]+\\/[^/]+)\\/collaborators\\/([^/]+)\\/permission$/.exec(path))) {
    const repos = fs.existsSync(${permState}) ? JSON.parse(fs.readFileSync(${permState}, "utf8")) : {};
    const users = repos[m[1]] ?? { owner: "admin" };
    // Like GitHub: role_name is the level; permission is the legacy one, which folds maintain into write and triage into read.
    // A user not listed answers 404, as GitHub does for an account that doesn't exist.
    const role = users[decodeURIComponent(m[2])];
    if (role === undefined) notFound();
    const legacy = { maintain: "write", triage: "read" }[role] ?? role;
    process.stdout.write(JSON.stringify({ permission: legacy, role_name: role }) + "\\n");
  } else notFound();
} else if (args[0] === "api" && args[1] === "graphql") {
  // Only the linked-PR query, answered the way GitHub would: the issue named by owner/name/number,
  // its closing PRs (closed ones only with includeClosedPrs: true), with just the node fields asked for.
  const field = (flag, name) => values(flag).find((v) => v.startsWith(name + "="))?.slice(name.length + 1);
  const query = field("-f", "query") ?? "";
  const fail = (why) => { process.stderr.write("fake gh: graphql: " + why + "\\n"); process.exit(1); };
  const refs = /closedByPullRequestsReferences\\(([^)]*)\\)\\s*\\{\\s*nodes\\s*\\{([^}]*)\\}/.exec(query);
  if (!refs) fail("not the linked-PR query");
  if (!/\\bfirst:\\s*\\d+/.test(refs[1])) fail("a connection needs first or last");
  // -f sends a string, which GitHub rejects for $number: Int!.
  if (field("-F", "number") === undefined) fail("number must be sent with -F");
  const picked = refs[2].split(/\\s+/).filter(Boolean);
  const withClosed = /\\bincludeClosedPrs:\\s*true\\b/.test(refs[1]);
  const issue = state.issues.find((i) => i.repo === field("-F", "owner") + "/" + field("-F", "name") && i.number === Number(field("-F", "number")));
  const nodes = (issue?.prs ?? []).filter((p) => withClosed || p.state !== "CLOSED").map((p) => Object.fromEntries(picked.map((k) => [k, p[k]])));
  process.stdout.write(JSON.stringify({ data: { repository: { issue: issue ? { closedByPullRequestsReferences: { nodes } } : null } } }) + "\\n");
}
`;
}

// Streams what `claude -p --output-format stream-json --verbose` prints: an init event,
// an assistant message, and a final `result` event carrying the run's text.
// Each live process keeps a file in <running>; at start it appends how many there are
// to <peak>, so the most at once is the largest number there. The fixture for issue <n>
// (claude-<n>.json, from the `/buildit #<n>` or `/shipit <phase> #<n>` prompt) wins over the default claude.json.
function fakeClaude(log: string, fixturesDir: string, running: string, peak: string): string {
  return `#!/usr/bin/env node
${RECORD(log)}
const fs = require("node:fs");
const path = require("node:path");
if (!process.argv.includes("-p")) {
  // Interactive, as the UI's Terminal tab runs it: record the session, echo each line, exit on "exit".
  fs.writeFileSync(path.join(path.dirname(${log}), "claude-session-" + process.pid + ".json"), JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), cwd: process.cwd(), env: process.env }));
  process.stdout.write("fake claude ready\\r\\n");
  // Ignores the hangup a closed PTY sends, as a claude busy with a tool might: only the factory's SIGKILL ends it.
  process.on("SIGHUP", () => {});
  let pending = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    pending += chunk;
    let at;
    while ((at = pending.search(/[\\r\\n]/)) >= 0) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      if (line === "") continue;
      if (line === "exit") process.exit(0);
      process.stdout.write("echo:" + line + "\\r\\n");
    }
  });
  return;
}
const mine = path.join(${running}, String(process.pid));
fs.writeFileSync(mine, "");
process.on("exit", () => fs.rmSync(mine, { force: true }));
process.on("SIGTERM", () => process.exit(143));
fs.appendFileSync(${peak}, fs.readdirSync(${running}).length + "\\n");
const prompt = process.argv[process.argv.indexOf("-p") + 1] ?? "";
const issue = /^\\/(?:buildit|shipit \\w+) #(\\d+)/.exec(prompt)?.[1] ?? "";
const fixture = [path.join(${fixturesDir}, "claude-" + issue + ".json"), path.join(${fixturesDir}, "claude.json")].find((f) => fs.existsSync(f));
const fx = fixture ? JSON.parse(fs.readFileSync(fixture, "utf8")) : { result: "" };
const hold = fx.holdUntil ? fx.holdUntil.replaceAll("{issue}", issue) : undefined;
const finish = () => {
if (fx.creates?.length) {
  const gh = path.join(${fixturesDir}, "gh.json");
  const state = fs.existsSync(gh) ? JSON.parse(fs.readFileSync(gh, "utf8")) : { issues: [] };
  state.issues.push(...fx.creates);
  fs.writeFileSync(gh, JSON.stringify(state));
}
const events = [
  { type: "system", subtype: "init", session_id: "fake", cwd: process.cwd() },
  { type: "assistant", session_id: "fake", message: { role: "assistant", content: [{ type: "text", text: fx.result }] } },
  { type: "result", subtype: "success", is_error: false, session_id: "fake", result: fx.result },
];
for (const event of events) process.stdout.write(JSON.stringify(event) + "\\n");
process.exitCode = fx.exitCode ?? 0;
};
if (!hold) finish();
else { const t = setInterval(() => { if (fs.existsSync(hold)) { clearInterval(t); finish(); } }, 25); }
`;
}

/**
 * The caller's environment minus anything that points gh or git elsewhere: GH_* and
 * GITHUB_* (tokens, hosts), and GIT_* (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE… are set
 * inside git hooks and would aim every git command at the caller's repo). Git config
 * is the harness's own, never the developer's.
 */
function isolatedEnv(): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([key]) => !/^(GH_|GITHUB_|GIT_)/.test(key));
  return { ...Object.fromEntries(kept), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=factory-e2e", "-c", "user.email=factory-e2e@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    env: isolatedEnv(),
  });
}

/**
 * A copy of this package's sources at `dir`, with its node_modules linked, and no `ui/`: a CLI
 * that finds no built UI beside it. Node resolves the linked bin to its real path, so the copy's
 * `ui/dist` is the one it looks for.
 */
function packageWithoutUi(dir: string): string {
  mkdirSync(dir);
  cpSync(join(PACKAGE_DIR, "src"), join(dir, "src"), { recursive: true });
  cpSync(join(PACKAGE_DIR, "package.json"), join(dir, "package.json"));
  symlinkSync(join(PACKAGE_DIR, "node_modules"), join(dir, "node_modules"));
  return join(dir, relative(PACKAGE_DIR, cliFromPackageBin()));
}

export function createHarness(opts: HarnessOptions = {}): Harness {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "shipit-factory-e2e-")));
  const origin = join(root, "repo.git");
  const repo = join(root, "repo");
  const home = join(root, "home");
  const binDir = join(root, "bin");
  const callsDir = join(root, "calls");
  const fixturesDir = join(root, "fixtures");
  for (const dir of [home, binDir, callsDir, fixturesDir]) mkdirSync(dir);
  const ghState = join(fixturesDir, "gh.json");
  const ghLabels = join(fixturesDir, "gh-labels.json");
  const ghPermissions = join(fixturesDir, "gh-permissions.json");
  const ghGithub = join(fixturesDir, "gh-github.json");
  const ghUploads = join(fixturesDir, "gh-uploads.json");
  const attachmentsDir = join(fixturesDir, "attachments");
  const claudeRunning = join(root, "running");
  const claudePeakFile = join(callsDir, "claude-peak.txt");
  mkdirSync(claudeRunning);

  /** A clone at <root>/<name> with a bare origin at <root>/<name>.git, holding `files` on `main`. */
  const addRepo = (name: string, files: Record<string, string>): string => {
    const clone = join(root, name);
    const bare = join(root, `${name}.git`);
    mkdirSync(clone);
    git(root, ["init", "--bare", "-b", "main", bare]);
    git(clone, ["init", "-b", "main"]);
    for (const [path, content] of Object.entries({ "README.md": "# fixture\n", ...files })) {
      mkdirSync(dirname(join(clone, path)), { recursive: true });
      writeFileSync(join(clone, path), content);
    }
    git(clone, ["add", "-A"]);
    git(clone, ["commit", "-m", "init"]);
    git(clone, ["remote", "add", "origin", bare]);
    git(clone, ["push", "-q", "-u", "origin", "main"]);
    return clone;
  };
  // The default repo has run /shipit init with the default labels, so the factory watches it.
  addRepo("repo", sdlcFiles());

  const fakes = {
    claude: fakeClaude(JSON.stringify(join(callsDir, "claude.jsonl")), JSON.stringify(fixturesDir), JSON.stringify(claudeRunning), JSON.stringify(claudePeakFile)),
    gh: fakeGh(JSON.stringify(join(callsDir, "gh.jsonl")), JSON.stringify(ghState), JSON.stringify(ghLabels), JSON.stringify(ghPermissions), JSON.stringify(ghGithub), JSON.stringify(ghUploads), JSON.stringify(attachmentsDir)),
  };
  for (const [name, script] of Object.entries(fakes)) {
    const path = join(binDir, name);
    writeFileSync(path, script);
    chmodSync(path, 0o755);
  }
  symlinkSync(opts.uiBuilt === false ? packageWithoutUi(join(root, "factory")) : cliFromPackageBin(), join(binDir, "shipit-factory"));

  // The isolated environment, with the fakes first on PATH and a throwaway HOME.
  const env: NodeJS.ProcessEnv = {
    ...isolatedEnv(),
    PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
    HOME: home,
  };

  const exec = (cmd: string, args: string[], opts: { timeoutMs?: number } = {}): RunOutput => {
    // A timeout, so a `start` that never stops fails its test instead of hanging the suite.
    const r = spawnSync(cmd, args, { cwd: repo, env, encoding: "utf8", timeout: opts.timeoutMs ?? 20_000, killSignal: "SIGKILL" });
    // A command that can't start (missing, not executable) or runs out of time is a failed run, not a crash.
    if (r.error) return { code: null, stdout: r.stdout ?? "", stderr: `${r.stderr ?? ""}${String(r.error)}` };
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  return {
    root,
    repo,
    origin,
    home,
    env,
    run: (args, opts) => exec("shipit-factory", args, opts),
    start(args, opts = {}) {
      const child = spawn("shipit-factory", args, { cwd: repo, env: { ...env, ...opts.env }, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (c: string) => { stdout += c; });
      child.stderr.setEncoding("utf8").on("data", (c: string) => { stderr += c; });
      const timer = setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs ?? 20_000);
      const done = new Promise<RunOutput>((resolve) => {
        child.on("error", (err) => { clearTimeout(timer); resolve({ code: null, stdout, stderr: `${stderr}${String(err)}` }); });
        child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
      });
      const waitFor = (line: RegExp): Promise<string> => {
        const re = new RegExp(line.source, line.flags.includes("m") ? line.flags : `${line.flags}m`);
        return new Promise<string>((resolve, reject) => {
          const check = () => {
            const m = re.exec(stdout);
            if (m) resolve(m[1] ?? m[0]);
          };
          check();
          child.stdout.on("data", check);
          void done.then((out) => reject(new Error(`shipit-factory ended without a line matching ${line}:\n${out.stdout}${out.stderr}`)));
        });
      };
      const ui = waitFor(/^UI: (\S+)$/);
      ui.catch(() => {}); // a test that never asks for the URL doesn't fail on it
      return Object.assign(done, {
        ui,
        waitFor,
        stop() {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
          return done;
        },
      });
    },
    writeConfig(yaml, opts = {}) {
      mkdirSync(join(home, ".shipit"), { recursive: true });
      writeFileSync(join(home, ".shipit", "shipit.yml"), `ui:\n  port: ${opts.uiPort ?? 0}\n${yaml}`);
    },
    exec,
    calls(name) {
      const file = join(callsDir, `${name}.jsonl`);
      if (!existsSync(file)) return [];
      // Only whole lines: a fake that is recording right now has created the file (or started its
      // line) but not finished writing it, and "" or half a line isn't JSON.
      const text = readFileSync(file, "utf8");
      return text.slice(0, text.lastIndexOf("\n") + 1).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call);
    },
    setIssues: (issues) => writeFileSync(ghState, JSON.stringify({ issues })),
    issues: () => (existsSync(ghState) ? (JSON.parse(readFileSync(ghState, "utf8")) as { issues: FakeIssue[] }).issues : []),
    setClaude: (fixture, issue) => writeFileSync(join(fixturesDir, issue === undefined ? "claude.json" : `claude-${issue}.json`), JSON.stringify(fixture)),
    claudePeak: () => (existsSync(claudePeakFile) ? Math.max(0, ...readFileSync(claudePeakFile, "utf8").trim().split("\n").map(Number)) : 0),
    claudeSessions: () =>
      readdirSync(callsDir)
        .filter((n) => /^claude-session-\d+\.json$/.test(n))
        .map((n) => JSON.parse(readFileSync(join(callsDir, n), "utf8")) as { pid: number; argv: string[]; cwd: string; env: Record<string, string> }),
    setRepoLabels(repoName, names) {
      const repos = existsSync(ghLabels) ? (JSON.parse(readFileSync(ghLabels, "utf8")) as Record<string, string[]>) : {};
      writeFileSync(ghLabels, JSON.stringify({ ...repos, [repoName]: names }));
    },
    repoLabels: (repoName) =>
      (existsSync(ghLabels) ? (JSON.parse(readFileSync(ghLabels, "utf8")) as Record<string, string[]>)[repoName] : undefined) ?? DEFAULT_REPO_LABELS,
    setPermissions(repoName, users) {
      const repos = existsSync(ghPermissions) ? (JSON.parse(readFileSync(ghPermissions, "utf8")) as Record<string, Record<string, string>>) : {};
      writeFileSync(ghPermissions, JSON.stringify({ ...repos, [repoName]: users }));
    },
    setGithubRepos: (github) => writeFileSync(ghGithub, JSON.stringify(github)),
    failUploads: (contents) => writeFileSync(ghUploads, JSON.stringify({ fail: contents.map((c) => createHash("sha256").update(c).digest("hex")) })),
    attachments: () =>
      Object.fromEntries((existsSync(attachmentsDir) ? readdirSync(attachmentsDir) : []).map((id) => [`https://github.com/user-attachments/assets/${id}`, readFileSync(join(attachmentsDir, id))])),
    addRepo,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
