import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import { ORCHESTRATOR_LINE, type RunRequest, type RunResult } from "./runner.ts";

const LABELS = { ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review" };

type FakeIssue = Issue & { labels: string[] };

const issue = (number: number, labels: string[], createdAt = `2026-12-0${number % 9 + 1}T00:00:00Z`): FakeIssue =>
  ({ number, title: `#${number}`, body: "", createdAt, labels });

function config(concurrency: number): FactoryConfig {
  return {
    pollIntervalSeconds: 60,
    concurrency,
    runTimeoutMinutes: 90,
    worktreeRoot: "/wt",
    logDir: "/logs",
    models: { build: "sonnet" },
    labels: LABELS,
    allowedTools: ["Read"], ui: { port: 0 },
    repos: [{ github: "acme/widget", path: "/src/widget" }],
  };
}

function memoryGitHub(issues: FakeIssue[]) {
  const lists: string[] = [];
  const github: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(repo, label) {
      lists.push(label);
      return issues.filter((i) => repo === "acme/widget" && i.labels.includes(label));
    },
    async setLabels(_repo, number, add, remove) {
      const i = issues.find((x) => x.number === number)!;
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add];
    },
    async comment() {},
    linkedPr: async () => null,
    hasCommentWithMarker: async () => false,
    missingLabels: async () => [],
    createLabels: async () => {}, createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
    // Every label was added by an admin, so the trust check (trust.ts) lets each one through.
    labelActor: async () => "owner",
    viewer: async () => "owner", comments: async () => [],
    permission: async () => "admin",
  };
  return { github, issues, lists };
}

/** Deps with no git or claude; each run ends when the test calls `end(<n>)`. */
function deps(github: GitHub) {
  const requests: RunRequest[] = [];
  const worktrees: string[] = [];
  const enders = new Map<number, (r: RunResult) => void>();
  const d: PollDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    // Every repo has run /shipkit init with LABELS, so repo health lets its issues through.
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async (_clone, path) => { worktrees.push(path); return "reused"; },
    startRun: (req) => {
      requests.push(req);
      return { result: new Promise<RunResult>((r) => enders.set(req.issue, r)), logFile: "/logs/x.jsonl", stop() {} };
    },
    log: () => {},
    warn: (line) => { throw new Error(line); },
  };
  const end = (n: number) => enders.get(n)!({ kind: "done", prUrl: `https://github.com/acme/widget/pull/${n}` });
  return { d, requests, worktrees, end };
}

describe("resume after a restart (F3.4)", () => {
  it("F1.4c: blocks, and doesn't run, a leftover building issue whose Models line now has an invalid build model", async () => {
    const gh = memoryGitHub([{ ...issue(4, [LABELS.building]), body: "Models: build `id`" }]);
    const comments: string[] = [];
    gh.github.comment = async (_repo, _n, body) => { comments.push(body); };
    const { d, requests, worktrees } = deps(gh.github);
    d.warn = () => {};
    await poll(createFactory(config(2), d));
    expect(requests).toEqual([]);
    expect(worktrees).toEqual([]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.blocked]);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain("invalid build model in Models line");
  });
  it("F2.8: doesn't resume a leftover whose worktree has a terminal session open, and resumes it once the session ends", async () => {
    const gh = memoryGitHub([issue(4, [LABELS.building]), issue(6, [LABELS.building])]);
    const { d, requests } = deps(gh.github);
    const f = createFactory(config(2), d);
    let open = true;
    f.held = (repo, n) => open && repo === "acme/widget" && n === 4;
    await poll(f);
    expect(requests.map((r) => r.issue)).toEqual([6]);
    open = false;
    await poll(f);
    expect(requests.map((r) => r.issue)).toEqual([6, 4]);
  });

  it("on the first poll, runs each issue left building in its existing worktree, labels unchanged", async () => {
    const gh = memoryGitHub([issue(4, ["bug", LABELS.building])]);
    const { d, requests, worktrees } = deps(gh.github);
    await poll(createFactory(config(2), d));
    expect(worktrees).toEqual(["/wt/acme-widget/issue-4"]);
    expect(requests).toEqual([{ repo: "acme/widget", issue: 4, worktree: "/wt/acme-widget/issue-4", prompt: `/buildkit #4 --build-model sonnet\n\n${ORCHESTRATOR_LINE}\nLabels: ready=${LABELS.ready} question=${LABELS.question}` }]);
    expect(gh.issues[0]!.labels).toEqual(["bug", LABELS.building]);
  });

  it("on the first poll, resumes every leftover across repos that fits, oldest first, each in its own worktree", async () => {
    const issues = [
      { ...issue(5, [LABELS.building], "2026-12-05T00:00:00Z"), repo: "acme/widget" },
      { ...issue(3, [LABELS.building], "2026-12-03T00:00:00Z"), repo: "acme/widget" },
      { ...issue(4, [LABELS.building], "2026-12-04T00:00:00Z"), repo: "acme/gadget" },
      { ...issue(9, [LABELS.building], "2026-12-09T00:00:00Z"), repo: "acme/gadget" },
    ];
    const github: GitHub = {
      issue: async () => { throw new Error("gh issue view: not used here"); },
      async issuesWithLabel(repo, label) { return issues.filter((i) => i.repo === repo && i.labels.includes(label)); },
      async setLabels() {},
      async comment() {},
      linkedPr: async () => null,
      hasCommentWithMarker: async () => false,
      missingLabels: async () => [],
      createLabels: async () => {}, createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
      // Every label was added by an admin, so the trust check (trust.ts) lets each one through.
      labelActor: async () => "owner",
      viewer: async () => "owner", comments: async () => [],
      permission: async () => "admin",
    };
    const { d, requests } = deps(github);
    const cfg = { ...config(3), repos: [{ github: "acme/widget", path: "/src/widget" }, { github: "acme/gadget", path: "/src/gadget" }] };
    await poll(createFactory(cfg, d));
    // Three slots: the three oldest start at once; the newest waits.
    expect(requests.map((r) => [r.repo, r.issue, r.worktree])).toEqual([
      ["acme/widget", 3, "/wt/acme-widget/issue-3"],
      ["acme/gadget", 4, "/wt/acme-gadget/issue-4"],
      ["acme/widget", 5, "/wt/acme-widget/issue-5"],
    ]);
  });

  it("counts resumed runs against the limit: the rest wait, oldest first, ahead of ready issues", async () => {
    const gh = memoryGitHub([
      issue(5, [LABELS.building], "2026-12-05T00:00:00Z"),
      issue(3, [LABELS.building], "2026-12-03T00:00:00Z"),
      issue(1, [LABELS.ready], "2026-12-01T00:00:00Z"),
    ]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(1), d);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([3]);
    // The ready issue waits untouched while the limit is taken.
    expect(gh.issues[2]!.labels).toEqual([LABELS.ready]);
    end(3);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([3, 5]);
    end(5);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([3, 5, 1]);
  });

  it("drops a waiting leftover that is no longer building by the time a slot frees", async () => {
    const gh = memoryGitHub([issue(3, [LABELS.building], "2026-12-03T00:00:00Z"), issue(5, [LABELS.building], "2026-12-05T00:00:00Z")]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(1), d);
    await poll(factory);
    gh.issues[1]!.labels = []; // the owner took #5 off the board meanwhile
    end(3);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([3]);
  });

  it("only resumes what was building at start: an issue labelled building later is not run by the scan", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.ready])]);
    const { d, requests } = deps(gh.github);
    const factory = createFactory(config(3), d);
    await poll(factory);
    gh.issues.push(issue(8, [LABELS.building]));
    await poll(factory);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([7]);
  });

  it("stops reading building issues once every leftover has been resumed or dropped", async () => {
    const gh = memoryGitHub([issue(3, [LABELS.building])]);
    const { d } = deps(gh.github);
    const factory = createFactory(config(2), d);
    await poll(factory);
    await poll(factory);
    expect(gh.lists.filter((l) => l === LABELS.building)).toHaveLength(1);
  });
});

describe("resume a request", () => {
  it("runs a request left building with /buildkit, and its DONE takes request off; leaves a stage with no run (tracking) alone", async () => {
    const gh = memoryGitHub([issue(4, [LABELS.request, LABELS.building]), issue(5, [LABELS.tracking, LABELS.building])]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(2), d);
    await poll(factory);
    expect(requests.map((r) => r.prompt.split("\n")[0])).toEqual(["/buildkit #4 --build-model sonnet"]);
    end(4);
    await poll(factory);
    expect(gh.issues[0]!.labels).toEqual([LABELS.inReview]);
    expect(gh.issues[1]!.labels).toEqual([LABELS.tracking, LABELS.building]);
    expect(requests).toHaveLength(1);
  });

  it("F2.3: resumes a plan left building with /shipkit plan and the approval line its labels give; leaves one awaiting a gate nobody set alone", async () => {
    const { plan, awaitingApproval, approved } = LABELS;
    const gh = memoryGitHub([issue(4, [plan, LABELS.building]), issue(5, [plan, awaitingApproval, approved, LABELS.building]), issue(6, [plan, awaitingApproval, LABELS.building])]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(3), d));
    expect(requests.map((r) => [r.issue, r.prompt.split("\n")[0], r.prompt.split("\n").filter((l) => l.startsWith("The owner approved"))])).toEqual([
      [4, "/shipkit plan #4 --build-model sonnet", ["The owner approved the spec."]],
      [5, "/shipkit plan #5 --build-model sonnet", ["The owner approved the plan."]],
    ]);
  });

  it("F7.4: doesn't resume an issue left building with conflicting stage labels", async () => {
    const gh = memoryGitHub([issue(4, [LABELS.request, LABELS.ready, LABELS.building])]);
    const { d, requests } = deps(gh.github);
    const factory = createFactory(config(2), d);
    await poll(factory);
    await poll(factory);
    expect(requests).toEqual([]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.request, LABELS.ready, LABELS.building]);
  });
});

describe("retry a blocked issue (F2.4)", () => {
  it("claims a blocked issue given ready again and runs it in the worktree it already has", async () => {
    const gh = memoryGitHub([issue(6, [LABELS.blocked, LABELS.ready])]);
    const { d, requests, worktrees } = deps(gh.github);
    await poll(createFactory(config(1), d));
    expect(gh.issues[0]!.labels).toEqual([LABELS.building]);
    expect(worktrees).toEqual(["/wt/acme-widget/issue-6"]);
    expect(requests.map((r) => r.worktree)).toEqual(["/wt/acme-widget/issue-6"]);
  });
});

describe("resume only what a collaborator or the factory left building (F9.1, extended to building)", () => {
  /** Who added building on each issue; anyone else is the factory's own user. */
  function withActors(gh: ReturnType<typeof memoryGitHub>, actors: Record<number, string>) {
    const comments: { n: number; body: string }[] = [];
    const permissions: Record<string, "admin" | "read"> = { owner: "admin", mallory: "read" };
    gh.github.labelActor = async (_repo, n, label) => (label === LABELS.building ? actors[n] ?? "factory" : "owner");
    gh.github.permission = async (_repo, user) => permissions[user] ?? "none";
    gh.github.viewer = async () => "factory";
    gh.github.comment = async (_repo, n, body) => { comments.push({ n, body }); };
    gh.github.hasCommentWithMarker = async (_repo, n, marker) => comments.some((c) => c.n === n && c.body.includes(marker));
    return comments;
  }

  it("F9.1: doesn't resume an issue a read-only user labelled building; comments once; still resumes the factory's and a collaborator's", async () => {
    const gh = memoryGitHub([issue(4, [LABELS.building]), issue(5, [LABELS.building]), issue(6, [LABELS.building])]);
    const comments = withActors(gh, { 4: "mallory", 6: "owner" });
    const { d, requests } = deps(gh.github);
    const factory = createFactory(config(3), d);
    await poll(factory);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([5, 6]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.building]);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.n).toBe(4);
    expect(comments[0]!.body).toContain("<!-- shipit-factory:untrusted-label -->");
    expect(comments[0]!.body).toContain(`\`${LABELS.building}\``);
    expect(comments[0]!.body).toMatch(/collaborator with write access must add it/);
  });

  it("F9.1: an untrusted leftover takes no slot: the oldest ready issue gets it", async () => {
    const gh = memoryGitHub([issue(4, [LABELS.building]), issue(5, [LABELS.ready])]);
    withActors(gh, { 4: "mallory" });
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(1), d));
    expect(requests.map((r) => r.issue)).toEqual([5]);
  });

  it("F9.1: a leftover whose check GitHub can't answer isn't resumed this poll, doesn't stop the others, and is tried again", async () => {
    const gh = memoryGitHub([issue(4, [LABELS.building]), issue(5, [LABELS.building])]);
    withActors(gh, {});
    const working = gh.github.labelActor;
    gh.github.labelActor = async (repo, n, label) => { if (n === 4) throw new Error("gh: HTTP 502"); return working(repo, n, label); };
    const { d, requests } = deps(gh.github);
    const warnings: string[] = [];
    d.warn = (line) => { warnings.push(line); };
    const factory = createFactory(config(2), d);
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([5]);
    expect(warnings).toEqual([expect.stringMatching(/^acme\/widget#4 .*HTTP 502/)]);
    gh.github.labelActor = working;
    await poll(factory);
    expect(requests.map((r) => r.issue)).toEqual([5, 4]);
  });
});
