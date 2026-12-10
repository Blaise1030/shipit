import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, poll, runLoop, startupReport, type PollDeps } from "./poll.ts";
import type { RunRequest, RunResult } from "./runner.ts";
import { NotAWorktreeError } from "./worktree.ts";

const LABELS = { ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review" };

function config(over: Partial<FactoryConfig> = {}): FactoryConfig {
  return {
    pollIntervalSeconds: 45,
    concurrency: 1,
    runTimeoutMinutes: 90,
    worktreeRoot: "/wt",
    logDir: "/logs",
    models: {},
    labels: LABELS,
    allowedTools: ["Read"],
    repos: [{ github: "acme/widget", path: "/src/widget" }],
    ...over,
  };
}

/** GitHub as one repo's issues in memory, with labels that setLabels really changes. */
function memoryGitHub(issues: (Issue & { labels: string[] })[]) {
  const listCalls: string[] = [];
  const github: GitHub = {
    async issuesWithLabel(repo, label) {
      listCalls.push(`${repo} ${label}`);
      return issues.filter((i) => repo === "acme/widget" && i.labels.includes(label));
    },
    async setLabels(repo, number, add, remove) {
      const issue = issues.find((i) => repo === "acme/widget" && i.number === number)!;
      issue.labels = [...issue.labels.filter((l) => !remove.includes(l)), ...add];
    },
    ...noPrs,
    missingLabels: async () => [],
    createLabels: async () => {},
    // Every label was added by an admin, so the trust check (trust.ts) lets each one through.
    labelActor: async () => "owner",
    viewer: async () => "owner",
    permission: async () => "admin",
  };
  return { github, issues, listCalls };
}

// No issue here has a linked PR, so cleanup (cleanup.test.ts) leaves every one alone.
const noPrs = { linkedPr: async () => null, comment: async () => {}, hasCommentWithMarker: async () => false };
/** Every repo has run /shipkit init with LABELS, so repo health lets its issues through. */
const HEALTHY_FILES: Record<string, string> = {
  "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
  "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
};

const issue = (number: number, labels: string[]) => ({ number, title: `#${number}`, body: "", createdAt: "2026-12-01T00:00:00Z", labels });

/** Deps with no git or claude: runs end when `finishRun` is called. */
function deps(github: GitHub) {
  const requests: RunRequest[] = [];
  const worktrees: string[][] = [];
  let finishRun: (r: RunResult) => void = () => {};
  const d: PollDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    readAtCommit: async (_clone, _commit, path) => HEALTHY_FILES[path] ?? null,
    ensureWorktree: async (clone, path, commit) => { worktrees.push([clone, path, commit]); return "created"; },
    startRun: (req) => {
      requests.push(req);
      return { result: new Promise<RunResult>((resolve) => { finishRun = resolve; }), logFile: "/logs/x.jsonl", stop() {} };
    },
    log: () => {},
    warn: (line) => { throw new Error(line); },
  };
  return { d, requests, worktrees, finish: (r: RunResult) => finishRun(r) };
}

describe("poll", () => {
  it("claims a ready issue when a slot is free: adds building, removes ready and blocked", async () => {
    const gh = memoryGitHub([issue(7, ["bug", LABELS.ready, LABELS.blocked])]);
    const { d, requests, worktrees } = deps(gh.github);
    await poll(createFactory(config(), d));
    expect(gh.issues[0]!.labels).toEqual(["bug", LABELS.building]);
    // The worktree comes from the configured clone, at the tip fetched in this poll.
    expect(worktrees).toEqual([["/src/widget", "/wt/acme-widget/issue-7", "abc123"]]);
    expect(requests).toEqual([{ repo: "acme/widget", issue: 7, worktree: "/wt/acme-widget/issue-7", models: {} }]);
  });

  it("moves an issue whose run ended DONE: PR <url> from building to in review on the next poll", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.ready])]);
    const { d, finish } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    finish({ kind: "done", prUrl: "https://github.com/acme/widget/pull/8" });
    await poll(factory);
    expect(gh.issues[0]!.labels).toEqual([LABELS.inReview]);
  });

  it("keeps a DONE run until its relabel succeeds, so a gh failure is retried on the next poll", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.ready])]);
    const { d, finish } = deps(gh.github);
    const warnings: string[] = [];
    d.warn = (line) => { warnings.push(line); };
    const setLabels = gh.github.setLabels;
    let failNext = false;
    d.github = { ...gh.github, setLabels: async (...args) => {
      if (failNext) { failNext = false; throw new Error("gh: network down"); }
      return setLabels(...args);
    } };
    const factory = createFactory(config(), d);
    await poll(factory);
    finish({ kind: "done", prUrl: "https://github.com/acme/widget/pull/8" });
    failNext = true;
    await poll(factory).catch(() => {});
    await poll(factory);
    expect(gh.issues[0]!.labels).toEqual([LABELS.inReview]);
  });

  it("still starts the other claimed issues when one can't start, and retries that one next poll", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.ready]), issue(8, [LABELS.ready])]);
    const { d, requests } = deps(gh.github);
    const warnings: string[] = [];
    d.warn = (line) => { warnings.push(line); };
    let broken = true;
    const ensure = d.ensureWorktree;
    d.ensureWorktree = async (clone, path, commit) => {
      if (broken && path.endsWith("issue-7")) throw new Error("worktree add failed");
      return ensure(clone, path, commit);
    };
    const factory = createFactory(config({ concurrency: 2 }), d);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([8]);
    expect(warnings.join("\n")).toMatch(/acme\/widget#7.*worktree add failed/);
    broken = false;
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([8, 7]);
  });

  it("starts each run with its models from the issue's Models: line, then the repo, then the top level", async () => {
    const gh = memoryGitHub([
      { ...issue(7, [LABELS.ready]), body: "Fix it.\nModels: build haiku" },
      issue(8, [LABELS.ready]),
    ]);
    const { d, requests } = deps(gh.github);
    const cfg = config({
      concurrency: 2,
      // The top level sets both, so a repo/top mix-up shows in either half.
      models: { build: "opus", review: "opus" },
      repos: [{ github: "acme/widget", path: "/src/widget", models: { build: "sonnet" } }],
    });
    await poll(createFactory(cfg, d));
    expect(requests.map((r) => [r.issue, r.models])).toEqual([
      [7, { build: "haiku", review: "opus" }],
      [8, { build: "sonnet", review: "opus" }],
    ]);
  });

  it("applies a repo's models only to that repo's issues", async () => {
    const issues = [{ ...issue(7, [LABELS.ready]), repo: "acme/widget" }, { ...issue(9, [LABELS.ready]), repo: "acme/gadget" }];
    const github: GitHub = {
      async issuesWithLabel(repo, label) { return issues.filter((i) => i.repo === repo && i.labels.includes(label)); },
      async setLabels() {},
      ...noPrs,
      missingLabels: async () => [],
      createLabels: async () => {},
      // Every label was added by an admin, so the trust check (trust.ts) lets each one through.
      labelActor: async () => "owner",
      viewer: async () => "owner",
      permission: async () => "admin",
    };
    const { d, requests } = deps(github);
    const cfg = config({
      concurrency: 2,
      models: { build: "opus", review: "opus" },
      repos: [
        { github: "acme/widget", path: "/src/widget", models: { build: "sonnet", review: "haiku" } },
        { github: "acme/gadget", path: "/src/gadget" },
      ],
    });
    await poll(createFactory(cfg, d));
    expect(requests.map((r) => [r.repo, r.issue, r.models])).toEqual([
      ["acme/widget", 7, { build: "sonnet", review: "haiku" }],
      ["acme/gadget", 9, { build: "opus", review: "opus" }],
    ]);
  });

  it("F1.4c: blocks with the reason, and never runs, an issue whose Models line has an invalid build model", async () => {
    const gh = memoryGitHub([
      { ...issue(7, [LABELS.ready]), body: "Models: build opus;id · review opus" },
      issue(8, [LABELS.ready]),
    ]);
    const comments: string[] = [];
    gh.github.comment = async (_repo, _n, body) => { comments.push(body); };
    const { d, requests, worktrees } = deps(gh.github);
    const warnings: string[] = [];
    d.warn = (line) => { warnings.push(line); };
    const factory = createFactory(config({ concurrency: 2 }), d);
    await poll(factory);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([8]);
    expect(worktrees.map((w) => w[1])).toEqual(["/wt/acme-widget/issue-8"]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.blocked]);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain("invalid build model in Models line");
    expect(warnings.join("\n")).toMatch(/acme\/widget#7.*invalid build model in Models line.*marked q:blocked/);
  });

  it("blocks with a comment, and doesn't run or retry, an issue whose worktree path isn't a worktree of the repo", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.ready])]);
    const comments: string[] = [];
    gh.github.comment = async (_repo, _n, body) => { comments.push(body); };
    const { d, requests } = deps(gh.github);
    const warnings: string[] = [];
    d.warn = (line) => { warnings.push(line); };
    let tries = 0;
    d.ensureWorktree = async (clone, path) => { tries++; throw new NotAWorktreeError(path, clone); };
    const factory = createFactory(config(), d);
    await poll(factory);
    await poll(factory);
    expect(requests).toEqual([]);
    expect(tries).toBe(1);
    expect(gh.issues[0]!.labels).toEqual([LABELS.blocked]);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain("/wt/acme-widget/issue-7 exists but isn't a git worktree of /src/widget");
    expect(warnings.join("\n")).toMatch(/acme\/widget#7.*isn't a git worktree.*marked q:blocked/);
  });

  it("when gh fails to block an issue whose path isn't a worktree, still starts the others and blocks it next poll", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.ready]), issue(8, [LABELS.ready])]);
    const { d, requests } = deps(gh.github);
    d.warn = () => {};
    const setLabels = gh.github.setLabels;
    d.github = { ...gh.github, setLabels: async (repo, n, add, remove) => {
      if (add.includes(LABELS.blocked) && !failedOnce) { failedOnce = true; throw new Error("gh: network down"); }
      return setLabels(repo, n, add, remove);
    } };
    let failedOnce = false;
    let tries = 0;
    const comments: string[] = [];
    d.github.comment = async (_repo, _n, body) => { comments.push(body); };
    d.ensureWorktree = async (clone, path) => {
      if (path.endsWith("issue-7")) { tries++; throw new NotAWorktreeError(path, clone); }
      return "created";
    };
    const factory = createFactory(config({ concurrency: 2 }), d);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([8]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.building]);
    await poll(factory);
    await poll(factory);
    expect(gh.issues[0]!.labels).toEqual([LABELS.blocked]);
    expect(requests.map((r) => r.issue)).toEqual([8]);
    // One comment, whichever poll managed the relabel; no retries after it's blocked.
    expect(comments).toHaveLength(1);
    expect(tries).toBe(2);
  });
});

describe("start", () => {
  it("reports each repo as watching with the labels, concurrency and poll interval", () => {
    const report = startupReport(config({ concurrency: 2, repos: [{ github: "acme/widget", path: "/a" }, { github: "acme/gadget", path: "/b" }] }));
    expect(report).toMatch(/^acme\/widget\s+watching$/m);
    expect(report).toMatch(/^acme\/gadget\s+watching$/m);
    for (const name of Object.values(LABELS)) expect(report).toContain(name);
    expect(report).toMatch(/^Concurrency: 2$/m);
    expect(report).toMatch(/^Poll interval: 45s$/m);
  });

  it("polls every pollIntervalSeconds until --max-polls is reached", async () => {
    const gh = memoryGitHub([]);
    const sleeps: number[] = [];
    await runLoop(createFactory(config(), deps(gh.github).d), { maxPolls: 3, sleep: async (ms) => { sleeps.push(ms); } });
    expect(gh.listCalls.filter((c) => c.endsWith(LABELS.ready))).toHaveLength(3);
    expect(gh.listCalls.filter((c) => c.endsWith(LABELS.inReview))).toHaveLength(3);
    // Plus the one start-up scan for leftover building issues, and nothing else.
    expect(gh.listCalls.filter((c) => c.endsWith(LABELS.building))).toHaveLength(1);
    expect(gh.listCalls).toHaveLength(7);
    expect(sleeps).toEqual([45_000, 45_000]);
  });
});
