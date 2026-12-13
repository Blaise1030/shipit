import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGitHub } from "./github.ts";

// The real createGitHub against a fake `gh` first on PATH: what it asks gh and how it reads the answers.
let dir: string;
let path: string | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "github-"));
  path = process.env.PATH;
  process.env.PATH = `${dir}${delimiter}${path ?? ""}`;
});
afterEach(() => {
  process.env.PATH = path;
  rmSync(dir, { recursive: true, force: true });
});

/** A `gh` that appends each call's argv to <dir>/calls, then runs `body` (JS with `args` in scope). */
function fakeGh(body: string): () => string[][] {
  const file = join(dir, "gh");
  writeFileSync(file, `#!/usr/bin/env node\nconst args = process.argv.slice(2);\nrequire("node:fs").appendFileSync(${JSON.stringify(join(dir, "calls"))}, JSON.stringify(args) + "\\n");\n${body}\n`);
  chmodSync(file, 0o755);
  return () => (existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n").map((l: string) => JSON.parse(l) as string[]) : []);
}

describe("listOwners (F1.2)", () => {
  it("is the viewer's login then every organisation, however many pages gh prints", async () => {
    const calls = fakeGh(`
      if (args[1] === "user") console.log(JSON.stringify({ login: "me" }));
      else if (args[1] === "user/orgs") { console.log(JSON.stringify([{ login: "o1" }, { login: "o2" }])); console.log(JSON.stringify([{ login: "o3" }])); }
    `);
    expect(await createGitHub().listOwners()).toEqual(["me", "o1", "o2", "o3"]);
    expect(calls()).toEqual([["api", "user"], ["api", "user/orgs", "--paginate"]]);
  });

  it("is only the viewer when gh prints no organisations", async () => {
    fakeGh(`if (args[1] === "user") console.log(JSON.stringify({ login: "me" })); else console.log("[]");`);
    expect(await createGitHub().listOwners()).toEqual(["me"]);
  });
});

describe("listRepos (F1.2, F1.4)", () => {
  it("asks for one owner's 1,000 most recent repos and maps gh's fields", async () => {
    const calls = fakeGh(`console.log(JSON.stringify([{ nameWithOwner: "o/a", pushedAt: "2026-01-02T00:00:00Z", isArchived: true }]));`);
    expect(await createGitHub().listRepos("o")).toEqual([{ github: "o/a", pushedAt: "2026-01-02T00:00:00Z", archived: true }]);
    expect(calls()).toEqual([["repo", "list", "o", "--json", "nameWithOwner,pushedAt,isArchived", "--limit", "1000"]]);
  });

  it("fails with what gh wrote to stderr, not Node's Command failed", async () => {
    fakeGh(`process.stderr.write("HTTP 502: bad gateway\\n"); process.exit(1);`);
    await expect(createGitHub().listRepos("o")).rejects.toThrow(/^HTTP 502: bad gateway$/);
  });
});

describe("repoExists (F2.4)", () => {
  it("is true when gh views the repo, asking with the repo as one argument", async () => {
    const calls = fakeGh(`console.log("{}");`);
    expect(await createGitHub().repoExists("o/n")).toBe(true);
    expect(calls()).toEqual([["repo", "view", "o/n", "--json", "nameWithOwner"]]);
  });

  it("is false for a repo GitHub doesn't have", async () => {
    fakeGh(`process.stderr.write("GraphQL: Could not resolve to a Repository with the name 'o/n'. (repository)\\n"); process.exit(1);`);
    expect(await createGitHub().repoExists("o/n")).toBe(false);
  });

  it("throws gh's message for any other failure", async () => {
    fakeGh(`process.stderr.write("error connecting to api.github.com\\n"); process.exit(1);`);
    await expect(createGitHub().repoExists("o/n")).rejects.toThrow(/^error connecting to api.github.com$/);
  });
});

describe("createIssue with a body file and attachments (images F1.2, F2.3)", () => {
  const files = { file: "/tmp/req-x/body.md", attach: ["/tmp/req-x/1.png", "/tmp/req-x/2.jpg"] };

  it("passes the body file and each attachment as their own absolute path arguments, and the labels together", async () => {
    const calls = fakeGh(`console.log("https://github.com/o/n/issues/9");`);
    expect(await createGitHub().createIssue("o/n", "-T", files, ["factory:request", "factory:blocked"])).toEqual({ number: 9, url: "https://github.com/o/n/issues/9" });
    expect(calls()).toEqual([["issue", "create", "-R", "o/n", "--title=-T", "--body-file", "/tmp/req-x/body.md", "--attach", "/tmp/req-x/1.png", "--attach", "/tmp/req-x/2.jpg", "--label", "factory:request,factory:blocked"]]);
  });

  it("F2.3: a non-zero exit that still printed the issue's URL is the created issue: some uploads failed", async () => {
    fakeGh(`console.log("https://github.com/o/n/issues/9"); process.stderr.write("failed to upload 2.jpg\\n"); process.exit(1);`);
    expect(await createGitHub().createIssue("o/n", "T", files, ["factory:request"])).toEqual({ number: 9, url: "https://github.com/o/n/issues/9" });
  });

  it("a non-zero exit with no issue URL is a failure", async () => {
    fakeGh(`process.stderr.write("HTTP 502\\n"); process.exit(1);`);
    await expect(createGitHub().createIssue("o/n", "T", files, ["factory:request"])).rejects.toThrow(/HTTP 502/);
  });

  it("F1.3: with a text body, as today: --body=, no --attach, and a non-zero exit fails even with a URL printed", async () => {
    const calls = fakeGh(`console.log("https://github.com/o/n/issues/9"); process.exit(1);`);
    await expect(createGitHub().createIssue("o/n", "T", "## Request\n\nx\n", ["factory:request"])).rejects.toThrow();
    expect(calls()).toEqual([["issue", "create", "-R", "o/n", "--title=T", "--body=## Request\n\nx\n", "--label", "factory:request"]]);
  });
});
