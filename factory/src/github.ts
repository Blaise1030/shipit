// The only module that runs gh. Tests put a fake gh on PATH.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Issue { number: number; title: string; body: string; createdAt: string }

export interface LinkedPr { url: string; state: "OPEN" | "MERGED" | "CLOSED" }

export interface GitHub {
  /** Issues in `repo` carrying `label`, open ones unless `state` is "all": one `gh issue list` call. */
  issuesWithLabel(repo: string, label: string, state?: "open" | "all"): Promise<Issue[]>;
  /** The PR that closes `issue` when merged: an open one first, then a merged one, then a closed one, else null. */
  linkedPr(repo: string, issue: number): Promise<LinkedPr | null>;
  setLabels(repo: string, issue: number, add: string[], remove: string[]): Promise<void>;
  comment(repo: string, issue: number, body: string): Promise<void>;
  hasCommentWithMarker(repo: string, issue: number, marker: string): Promise<boolean>;
  /** Which of `names` `repo` doesn't have as labels: one `gh label list` call. */
  missingLabels(repo: string, names: string[]): Promise<string[]>;
  /** Creates each label in `repo`. Only `shipit-factory labels` calls this. */
  createLabels(repo: string, names: string[]): Promise<void>;
  /**
   * Who put `label` on `issue` in its current state: the actor of the latest event that added or
   * removed it (added, for a label the issue has; removed, for the blocked label once it's gone),
   * or null if no event names one. One `gh api` call per 100 events.
   */
  labelActor(repo: string, issue: number, label: string): Promise<string | null>;
  /** `user`'s permission on `repo`; "none" for a user GitHub doesn't know. */
  permission(repo: string, user: string): Promise<Permission>;
}

export type Permission = "admin" | "maintain" | "write" | "triage" | "read" | "none";

const PERMISSIONS: readonly string[] = ["admin", "maintain", "write", "triage", "read", "none"];
const EVENTS_PER_PAGE = 100;

// Closing references with closed-unmerged PRs included (`gh issue view`'s field has no PR state).
const LINKED_PRS = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { closedByPullRequestsReferences(first: 50, includeClosedPrs: true) { nodes { url state } } }
  }
}`;

const PR_PRECEDENCE: LinkedPr["state"][] = ["OPEN", "MERGED", "CLOSED"];

async function gh(args: string[]): Promise<string> {
  const { stdout } = await run("gh", args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

export function createGitHub(): GitHub {
  return {
    async issuesWithLabel(repo, label, state = "open") {
      const out = await gh(["issue", "list", "-R", repo, "--label", label, "--state", state, "--json", "number,title,body,createdAt", "--limit", "1000"]);
      return JSON.parse(out) as Issue[];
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
    async missingLabels(repo, names) {
      const out = await gh(["label", "list", "-R", repo, "--json", "name", "--limit", "1000"]);
      // GitHub label names ignore case: Factory:Ready is factory:ready.
      const have = new Set((JSON.parse(out) as { name: string }[]).map((l) => l.name.toLowerCase()));
      return names.filter((n) => !have.has(n.toLowerCase()));
    },
    async createLabels(repo, names) {
      for (const name of names) await gh(["label", "create", name, "-R", repo]);
    },
    async labelActor(repo, issue, label) {
      type Event = { event: string; actor: { login: string } | null; label?: { name: string } };
      let actor: string | null = null;
      // Oldest first, a page at a time: the last matching event wins.
      for (let page = 1; ; page++) {
        const out = await gh(["api", `repos/${repo}/issues/${issue}/events?per_page=${EVENTS_PER_PAGE}&page=${page}`]);
        const events = JSON.parse(out) as Event[];
        for (const e of events) {
          // GitHub label names ignore case.
          if ((e.event === "labeled" || e.event === "unlabeled") && e.label?.name.toLowerCase() === label.toLowerCase()) {
            actor = e.actor?.login ?? null;
          }
        }
        if (events.length < EVENTS_PER_PAGE) return actor;
      }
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
  };
}
