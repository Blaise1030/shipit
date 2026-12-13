// The only module that runs gh. Tests put a fake gh on PATH.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** `author`: the login that opened it, when listed (a deleted account has none). */
export interface Issue { number: number; title: string; body: string; createdAt: string; labels: string[]; author?: string }

/** A body file and the files `gh issue create --attach` uploads, all absolute paths in one folder the factory made. */
export interface BodyFile { file: string; attach: string[] }

export interface LinkedPr { url: string; state: "OPEN" | "MERGED" | "CLOSED" }

/**
 * `repo`: the repo it lives in (`owner/name`); GitHub lets a parent have sub-issues from other repos.
 * `author`: the login that opened it, when GitHub names one (a deleted account has none).
 * `title` and `createdAt`: as GitHub lists them, for the graph's slice lanes.
 */
export interface SubIssue { repo: string; number: number; state: "OPEN" | "CLOSED"; labels: string[]; body: string; author?: string; title?: string; createdAt?: string }

/** `createdAt`: when it was posted (ISO 8601), when gh says. */
export interface Comment { author: string | null; body: string; createdAt?: string }

export interface GitHub {
  /** Issues in `repo` carrying `label`, open ones unless `state` is "all": one `gh issue list` call. */
  issuesWithLabel(repo: string, label: string, state?: "open" | "all"): Promise<Issue[]>;
  /** One issue or PR as it is now, labels and state included (part 3 F3.7): one `gh issue view` call. */
  issue(repo: string, n: number): Promise<Issue & { state: "OPEN" | "CLOSED" }>;
  /** The PR that closes `issue` when merged: an open one first, then a merged one, then a closed one, else null. */
  linkedPr(repo: string, issue: number): Promise<LinkedPr | null>;
  /**
   * Creates an issue in `repo` with each of `labels`: one `gh issue create` call. With `parent`, it
   * then links it as a sub-issue of `parent` (two `gh api` calls). intake.ts and the question step call this.
   * `body` is the text, or a body file with files to attach (images F1.2): gh uploads each and rewrites the body's
   * `./<name>` reference to it. Then a non-zero exit that printed the issue's URL is the issue, with the uploads
   * that worked (F2.3).
   */
  createIssue(repo: string, title: string, body: string | BodyFile, labels: string[], parent?: number): Promise<{ number: number; url: string }>;
  /** Links `child` as a sub-issue of `parent`: two `gh api` calls (its id, then the link). */
  addSubIssue(repo: string, parent: number, child: number): Promise<void>;
  /** `parent`'s sub-issues, open and closed: one `gh api` call per 100. */
  subIssues(repo: string, parent: number): Promise<SubIssue[]>;
  /** Closes `issue`, with `comment` posted on it if given: one `gh issue close` call. */
  closeIssue(repo: string, issue: number, comment?: string): Promise<void>;
  setLabels(repo: string, issue: number, add: string[], remove: string[]): Promise<void>;
  /**
   * Posts `body` on `issue`: one `gh issue comment` call. A PR's number works too: gh looks the number
   * up as an issue or a pull request, and GitHub comments on either the same way.
   */
  comment(repo: string, issue: number, body: string): Promise<void>;
  /** Whether any comment on `issue` (or PR) contains `marker`: one `gh issue view` call. */
  hasCommentWithMarker(repo: string, issue: number, marker: string): Promise<boolean>;
  /** `issue`'s comments, oldest first, with who wrote each (null for a deleted account): one `gh issue view` call. A PR's number works too. */
  comments(repo: string, issue: number): Promise<Comment[]>;
  /** Which of `names` `repo` doesn't have as labels: one `gh label list` call. */
  missingLabels(repo: string, names: string[]): Promise<string[]>;
  /** Creates each label in `repo`. Only `shipit-factory labels` calls this. */
  createLabels(repo: string, names: string[]): Promise<void>;
  /**
   * Who made `label`'s latest `change` on `issue`: the actor of the latest event that added or
   * removed it, if that event is that change ("added" for a label the issue has; "removed" for the
   * blocked label once it's gone), else null; also null if the event names no actor.
   * One `gh api` call per 100 events.
   */
  labelActor(repo: string, issue: number, label: string, change?: "added" | "removed"): Promise<string | null>;
  /** `user`'s permission on `repo`; "none" for a user GitHub doesn't know. */
  permission(repo: string, user: string): Promise<Permission>;
  /** The login `gh` is authenticated as: the account the factory labels with. */
  viewer(): Promise<string>;
}

/**
 * What the Repos tab asks of GitHub (docs/specs/2026-12-10-factory-repos.md). Apart from `GitHub` because only the
 * UI's repo routes use it: the poll never does, so the factory's many fakes of `GitHub` needn't know it.
 */
export interface RepoCatalog {
  listOwners(): Promise<string[]>;
  /** `owner`'s repos as `gh repo list` shows them, at most 1,000, archived ones included: one `gh repo list` call. Fails with gh's own message. */
  listRepos(owner: string): Promise<GithubRepo[]>;
  /** Whether `gh repo view` finds `repo` (`owner/name`, already checked for shape). False for a repo GitHub doesn't have; any other failure throws gh's own message. */
  repoExists(repo: string): Promise<boolean>;
}

/** One repo as `gh repo list` shows it. */
export interface GithubRepo { github: string; pushedAt: string; archived: boolean }

/** How many repos one `gh repo list` asks for: GitHub's own cut for a listing this way. */
export const REPO_LIST_LIMIT = 1000;

export type Permission = "admin" | "maintain" | "write" | "triage" | "read" | "none";

const PERMISSIONS: readonly string[] = ["admin", "maintain", "write", "triage", "read", "none"];
const PER_PAGE = 100;

// Closing references with closed-unmerged PRs included (`gh issue view`'s field has no PR state).
const LINKED_PRS = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { closedByPullRequestsReferences(first: 50, includeClosedPrs: true) { nodes { url state } } }
  }
}`;

/** The URL `gh issue create` prints for the issue it made. */
const ISSUE_URL = /^https:\/\/\S+\/issues\/\d+$/;

const PR_PRECEDENCE: LinkedPr["state"][] = ["OPEN", "MERGED", "CLOSED"];

async function gh(args: string[]): Promise<string> {
  const { stdout } = await run("gh", args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** gh's own message for a failed call: what it wrote to stderr, else Node's. */
function ghMessage(err: unknown): string {
  const stderr = (err as { stderr?: unknown }).stderr;
  return (typeof stderr === "string" && stderr.trim() !== "" ? stderr.trim() : (err as Error).message).split("\n").map((l) => l.trim()).filter(Boolean).join(" ");
}

/** The items of `gh api --paginate`'s output: one JSON array per page, printed back to back. */
function pages<T>(out: string): T[] {
  return (JSON.parse(`[${out.trim().replace(/\]\s*\[/g, "],[")}]`) as T[][]).flat();
}

async function addSubIssue(repo: string, parent: number, child: number): Promise<void> {
  // The sub-issue API takes the child's REST id, not its number; -F sends it as an integer.
  const { id } = JSON.parse(await gh(["api", `repos/${repo}/issues/${child}`])) as { id: number };
  await gh(["api", `repos/${repo}/issues/${parent}/sub_issues`, "-X", "POST", "-F", `sub_issue_id=${id}`]);
}

export function createGitHub(): GitHub & RepoCatalog {
  return {
    async issuesWithLabel(repo, label, state = "open") {
      const out = await gh(["issue", "list", "-R", repo, "--label", label, "--state", state, "--json", "number,title,body,createdAt,labels,author", "--limit", "1000"]);
      type Listed = Omit<Issue, "labels" | "author"> & { labels: { name: string }[]; author?: { login: string } | null };
      return (JSON.parse(out) as Listed[]).map(({ author, ...i }) => ({ ...i, labels: i.labels.map((l) => l.name), ...(author?.login ? { author: author.login } : {}) }));
    },
    async issue(repo, n) {
      const out = await gh(["issue", "view", String(n), "-R", repo, "--json", "number,title,body,createdAt,labels,author,state"]);
      type Viewed = Omit<Issue, "labels" | "author"> & { labels: { name: string }[]; author?: { login: string } | null; state: string };
      const { author, labels, state, ...i } = JSON.parse(out) as Viewed;
      // A merged PR's state is MERGED: closed, as far as acting on it goes.
      return { ...i, labels: labels.map((l) => l.name), state: state === "OPEN" ? "OPEN" : "CLOSED", ...(author?.login ? { author: author.login } : {}) };
    },
    async createIssue(repo, title, body, labels, parent) {
      // `--flag=value` keeps a title or body that starts with "-" from being read as a flag.
      const args = ["issue", "create", "-R", repo, `--title=${title}`];
      // A body file's paths are absolute, made by the factory (images F2.2), so they can't be read as a flag.
      if (typeof body === "string") args.push(`--body=${body}`);
      else args.push("--body-file", body.file, ...body.attach.flatMap((f) => ["--attach", f]));
      if (labels.length) args.push("--label", labels.join(","));
      let out: string;
      try {
        out = await gh(args);
      } catch (err) {
        // Images F2.3: when some uploads fail, gh still creates the issue with the others, prints its URL and exits
        // non-zero. The caller checks the created body for the images it lacks.
        const stdout = (err as { stdout?: unknown }).stdout;
        if (typeof body === "string" || typeof stdout !== "string" || !ISSUE_URL.test(stdout.trim().split("\n").at(-1)!)) throw err;
        out = stdout;
      }
      const url = out.trim().split("\n").at(-1)!;
      const number = /\/issues\/(\d+)$/.exec(url)?.[1];
      if (number === undefined) throw new Error(`gh issue create printed no issue URL: ${url}`);
      if (parent !== undefined) await addSubIssue(repo, parent, Number(number));
      return { number: Number(number), url };
    },
    addSubIssue,
    async subIssues(repo, parent) {
      type Listed = { number: number; title?: string; created_at?: string; state: string; labels: { name: string }[]; body: string | null; user?: { login: string } | null; repository_url: string };
      const subs: SubIssue[] = [];
      for (let page = 1; ; page++) {
        const out = await gh(["api", `repos/${repo}/issues/${parent}/sub_issues?per_page=${PER_PAGE}&page=${page}`]);
        const listed = JSON.parse(out) as Listed[];
        for (const i of listed) {
          // repository_url is https://api.github.com/repos/<owner>/<name>.
          const where = /\/repos\/([^/]+\/[^/]+)$/.exec(i.repository_url ?? "")?.[1] ?? "";
          subs.push({
            repo: where, number: i.number, state: i.state.toUpperCase() === "CLOSED" ? "CLOSED" : "OPEN", labels: i.labels.map((l) => l.name), body: i.body ?? "",
            ...(i.user?.login ? { author: i.user.login } : {}),
            ...(i.title !== undefined ? { title: i.title } : {}),
            ...(i.created_at !== undefined ? { createdAt: i.created_at } : {}),
          });
        }
        if (listed.length < PER_PAGE) break;
      }
      return subs;
    },
    async closeIssue(repo, issue, comment) {
      const args = ["issue", "close", String(issue), "-R", repo];
      // `--comment=` keeps a comment that starts with "-" from being read as a flag.
      if (comment !== undefined) args.push(`--comment=${comment}`);
      await gh(args);
    },
    async setLabels(repo, issue, add, remove) {
      const args = ["issue", "edit", String(issue), "-R", repo];
      if (add.length) args.push("--add-label", add.join(","));
      if (remove.length) args.push("--remove-label", remove.join(","));
      await gh(args);
    },
    async linkedPr(repo, issue) {
      const [owner, name] = repo.split("/");
      const out = await gh(["api", "graphql", "-f", `query=${LINKED_PRS}`, "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `number=${issue}`]);
      type Reply = { data: { repository: { issue: { closedByPullRequestsReferences: { nodes: LinkedPr[] } } | null } } };
      const nodes = (JSON.parse(out) as Reply).data.repository.issue?.closedByPullRequestsReferences.nodes ?? [];
      for (const state of PR_PRECEDENCE) {
        const pr = nodes.find((n) => n.state === state);
        if (pr) return { url: pr.url, state };
      }
      return null;
    },
    async comment(repo, issue, body) {
      // `--body=` keeps a body that starts with "-" from being read as a flag.
      await gh(["issue", "comment", String(issue), "-R", repo, `--body=${body}`]);
    },
    async hasCommentWithMarker(repo, issue, marker) {
      const out = await gh(["issue", "view", String(issue), "-R", repo, "--json", "comments"]);
      return (JSON.parse(out) as { comments: { body: string }[] }).comments.some((c) => c.body.includes(marker));
    },
    async comments(repo, issue) {
      const out = await gh(["issue", "view", String(issue), "-R", repo, "--json", "comments"]);
      type Listed = { body: string; author?: { login: string } | null; createdAt?: string };
      return (JSON.parse(out) as { comments: Listed[] }).comments.map((c) => ({ author: c.author?.login ?? null, body: c.body, ...(c.createdAt ? { createdAt: c.createdAt } : {}) }));
    },
    async missingLabels(repo, names) {
      const out = await gh(["label", "list", "-R", repo, "--json", "name", "--limit", "1000"]);
      // GitHub label names ignore case: Factory:Ready is factory:ready.
      const have = new Set((JSON.parse(out) as { name: string }[]).map((l) => l.name.toLowerCase()));
      return names.filter((n) => !have.has(n.toLowerCase()));
    },
    async createLabels(repo, names) {
      for (const name of names) await gh(["label", "create", name, "-R", repo]);
    },
    async labelActor(repo, issue, label, change = "added") {
      type Event = { event: string; actor: { login: string } | null; label?: { name: string } };
      let latest: Event | null = null;
      // Oldest first, a page at a time: the last matching event wins.
      for (let page = 1; ; page++) {
        const out = await gh(["api", `repos/${repo}/issues/${issue}/events?per_page=${PER_PAGE}&page=${page}`]);
        const events = JSON.parse(out) as Event[];
        for (const e of events) {
          // GitHub label names ignore case.
          if ((e.event === "labeled" || e.event === "unlabeled") && e.label?.name.toLowerCase() === label.toLowerCase()) latest = e;
        }
        if (events.length < PER_PAGE) break;
      }
      // Whoever made the other change didn't make this one: the feed may not show the latest yet.
      if (latest?.event !== (change === "added" ? "labeled" : "unlabeled")) return null;
      return latest.actor?.login ?? null;
    },
    async permission(repo, user) {
      let out: string;
      try {
        out = await gh(["api", `repos/${repo}/collaborators/${encodeURIComponent(user)}/permission`]);
      } catch (err) {
        // GitHub answers 404 for an account that no longer exists: it has no permission.
        if (/HTTP 404/.test((err as Error).message)) return "none";
        throw err;
      }
      // role_name tells maintain and triage apart; a custom role falls back to the base permission.
      const { permission, role_name } = JSON.parse(out) as { permission?: string; role_name?: string };
      for (const p of [role_name, permission]) if (p !== undefined && PERMISSIONS.includes(p)) return p as Permission;
      return "none";
    },
    async viewer() {
      return (JSON.parse(await gh(["api", "user"])) as { login: string }).login;
    },
    async listOwners() {
      try {
        const login = (JSON.parse(await gh(["api", "user"])) as { login: string }).login;
        const orgs = pages<{ login: string }>(await gh(["api", "user/orgs", "--paginate"]));
        return [login, ...orgs.map((o) => o.login)];
      } catch (err) {
        throw new Error(ghMessage(err));
      }
    },
    async listRepos(owner) {
      let out: string;
      try {
        out = await gh(["repo", "list", owner, "--json", "nameWithOwner,pushedAt,isArchived", "--limit", String(REPO_LIST_LIMIT)]);
      } catch (err) {
        throw new Error(ghMessage(err));
      }
      type Listed = { nameWithOwner: string; pushedAt: string; isArchived: boolean };
      return (JSON.parse(out) as Listed[]).map((r) => ({ github: r.nameWithOwner, pushedAt: r.pushedAt, archived: r.isArchived }));
    },
    async repoExists(repo) {
      try {
        await gh(["repo", "view", repo, "--json", "nameWithOwner"]);
        return true;
      } catch (err) {
        const message = ghMessage(err);
        if (/Could not resolve to a Repository|HTTP 404|Not Found/i.test(message)) return false;
        throw new Error(message);
      }
    },
  };
}
