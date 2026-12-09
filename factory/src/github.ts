// The only module that runs gh. Tests put a fake gh on PATH.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Issue { number: number; title: string; body: string; createdAt: string }

export interface GitHub {
  /** Open issues in `repo` carrying `label`: one `gh issue list` call. */
  issuesWithLabel(repo: string, label: string): Promise<Issue[]>;
  setLabels(repo: string, issue: number, add: string[], remove: string[]): Promise<void>;
  comment(repo: string, issue: number, body: string): Promise<void>;
}

async function gh(args: string[]): Promise<string> {
  const { stdout } = await run("gh", args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

export function createGitHub(): GitHub {
  return {
    async issuesWithLabel(repo, label) {
      const out = await gh(["issue", "list", "-R", repo, "--label", label, "--state", "open", "--json", "number,title,body,createdAt", "--limit", "1000"]);
      return JSON.parse(out) as Issue[];
    },
    async setLabels(repo, issue, add, remove) {
      const args = ["issue", "edit", String(issue), "-R", repo];
      if (add.length) args.push("--add-label", add.join(","));
      if (remove.length) args.push("--remove-label", remove.join(","));
      await gh(args);
    },
    async comment(repo, issue, body) {
      // `--body=` keeps a body that starts with "-" from being read as a flag.
      await gh(["issue", "comment", String(issue), "-R", repo, `--body=${body}`]);
    },
  };
}
