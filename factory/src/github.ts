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
}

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
  };
}
