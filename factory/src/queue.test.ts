import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import type { RunResult } from "./runner.ts";

const LABELS = { ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review" };

type FakeIssue = Issue & { repo: string; labels: string[] };

const issue = (repo: string, number: number, createdAt: string): FakeIssue =>
  ({ repo, number, title: `#${number}`, body: "", createdAt, labels: [LABELS.ready] });

function config(concurrency: number): FactoryConfig {
  return {
    pollIntervalSeconds: 60,
    concurrency,
    runTimeoutMinutes: 90,
    worktreeRoot: "/wt",
    logDir: "/logs",
    models: {},
    labels: LABELS,
    allowedTools: ["Read"], ui: { port: 0 },
    repos: [{ github: "acme/alpha", path: "/src/alpha" }, { github: "acme/beta", path: "/src/beta" }],
  };
}

/**
 * Issues across repos in memory; setLabels really changes them and is recorded. Every label was
 * added by `owner` (admin) unless `actors` says who added an issue's labels (`<repo>#<n>`).
 */
function memoryGitHub(issues: FakeIssue[], actors: Record<string, string> = {}) {
  const edits: string[] = [];
  const comments: { key: string; body: string }[] = [];
  const actorReads: string[] = [];
  const permissions: Record<string, "admin" | "read"> = { owner: "admin", mallory: "read" };
  const github: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(repo, label) {
      return issues.filter((i) => i.repo === repo && i.labels.includes(label));
    },
    async setLabels(repo, number, add, remove) {
      edits.push(`${repo}#${number}`);
      const i = issues.find((x) => x.repo === repo && x.number === number)!;
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add];
    },
    // No issue here has a linked PR, so cleanup (cleanup.test.ts) leaves every one alone.
    linkedPr: async () => null,
    async comment(repo, number, body) { comments.push({ key: `${repo}#${number}`, body }); },
    async hasCommentWithMarker(repo, number, marker) {
      return comments.some((c) => c.key === `${repo}#${number}` && c.body.includes(marker));
    },
    missingLabels: async () => [],
    createLabels: async () => {}, createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
    async labelActor(repo, number, label, change = "added") {
      actorReads.push(`${repo}#${number} ${label}${change === "removed" ? " removed" : ""}`);
      // `<repo>#<n> removed`: who last removed blocked. Unset: nobody did (the issue was never unblocked).
      if (change === "removed") return actors[`${repo}#${number} removed`] ?? null;
      return actors[`${repo}#${number}`] ?? "owner";
    },
    permission: async (_repo, user) => permissions[user] ?? "none",
    viewer: async () => "factory", comments: async () => [],
  };
  return { github, issues, edits, comments, actorReads };
}

/** Deps with no git or claude: each run ends when the test calls `end(<repo>#<n>)`. */
function deps(github: GitHub) {
  const started: string[] = [];
  const prompts = new Map<string, string>();
  const enders = new Map<string, (r: RunResult) => void>();
  let live = 0;
  let peak = 0;
  const d: PollDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    // Every repo has run /shipkit init with LABELS, so repo health lets its issues through.
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async () => "created",
    startRun: (req) => {
      const key = `${req.repo}#${req.issue}`;
      started.push(key);
      prompts.set(key, req.prompt);
      peak = Math.max(peak, ++live);
      const result = new Promise<RunResult>((resolve) => enders.set(key, (r) => { live--; resolve(r); }));
      return { result, logFile: "/logs/x.jsonl", stop() {} };
    },
    log: () => {},
    warn: (line) => { throw new Error(line); },
  };
  const end = (key: string) => enders.get(key)!({ kind: "done", prUrl: "https://github.com/acme/x/pull/1" });
  return { d, started, prompts, end, peak: () => peak };
}

describe("queue", () => {
  it("F3.1: never has more than `concurrency` runs active, however many issues are ready", async () => {
    const gh = memoryGitHub([
      issue("acme/alpha", 1, "2026-12-01T00:00:00Z"),
      issue("acme/alpha", 2, "2026-12-02T00:00:00Z"),
      issue("acme/beta", 3, "2026-12-03T00:00:00Z"),
      issue("acme/beta", 4, "2026-12-04T00:00:00Z"),
      issue("acme/beta", 5, "2026-12-05T00:00:00Z"),
    ]);
    const q = deps(gh.github);
    const factory = createFactory(config(2), q.d);
    for (let i = 0; i < 3; i++) await poll(factory);
    expect(q.started).toHaveLength(2);
    q.end(q.started[0]!);
    for (let i = 0; i < 3; i++) await poll(factory);
    expect(q.started).toHaveLength(3);
    expect(q.peak()).toBe(2);
  });

  it("F3.2: gives each free slot to the oldest ready issue by creation time, across repos", async () => {
    // alpha is listed first in the config, but beta's issue is older.
    const gh = memoryGitHub([
      issue("acme/alpha", 1, "2026-12-03T00:00:00Z"),
      issue("acme/alpha", 2, "2026-12-01T09:00:00Z"),
      issue("acme/beta", 7, "2026-12-01T08:00:00Z"),
      issue("acme/beta", 8, "2026-12-02T00:00:00Z"),
    ]);
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    await poll(factory);
    expect(q.started).toEqual(["acme/beta#7"]);
    q.end("acme/beta#7");
    await poll(factory);
    expect(q.started).toEqual(["acme/beta#7", "acme/alpha#2"]);
    q.end("acme/alpha#2");
    await poll(factory);
    q.end("acme/beta#8");
    await poll(factory);
    expect(q.started).toEqual(["acme/beta#7", "acme/alpha#2", "acme/beta#8", "acme/alpha#1"]);
  });

  it("F3.2: picks from the ready issues as they are when the slot frees, not as they were queued", async () => {
    const gh = memoryGitHub([
      issue("acme/alpha", 1, "2026-12-01T00:00:00Z"),
      issue("acme/alpha", 2, "2026-12-02T00:00:00Z"),
      issue("acme/beta", 3, "2026-12-03T00:00:00Z"),
    ]);
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    await poll(factory);
    // While the slot is busy, #2 loses ready and an older ready issue appears in beta.
    gh.issues[1]!.labels = [];
    gh.issues.push(issue("acme/beta", 9, "2026-11-30T00:00:00Z"));
    q.end("acme/alpha#1");
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#1", "acme/beta#9"]);
    q.end("acme/beta#9");
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#1", "acme/beta#9", "acme/beta#3"]);
  });

  it("F3.2: compares creation times as instants, not as text", async () => {
    // beta's 01:00+02:00 is 23:00Z the day before: older than alpha's issue, though it sorts later as text.
    const gh = memoryGitHub([
      issue("acme/alpha", 1, "2026-12-01T23:30:00Z"),
      issue("acme/beta", 2, "2026-12-02T01:00:00+02:00"),
    ]);
    const q = deps(gh.github);
    await poll(createFactory(config(1), q.d));
    expect(q.started).toEqual(["acme/beta#2"]);
  });

  it("F3.1: doesn't claim a running issue again when it gets the ready label back", async () => {
    const gh = memoryGitHub([issue("acme/alpha", 1, "2026-12-01T00:00:00Z")]);
    const q = deps(gh.github);
    const factory = createFactory(config(2), q.d);
    await poll(factory);
    gh.issues[0]!.labels.push(LABELS.ready);
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#1"]);
    expect(gh.edits).toEqual(["acme/alpha#1"]);
  });

  it("F2.8: doesn't claim a ready issue whose worktree has a terminal session open, until the session ends", async () => {
    const gh = memoryGitHub([issue("acme/alpha", 1, "2026-12-01T00:00:00Z"), issue("acme/alpha", 2, "2026-12-02T00:00:00Z")]);
    const q = deps(gh.github);
    const factory = createFactory(config(2), q.d);
    let open = true;
    factory.held = (repo, n) => open && repo === "acme/alpha" && n === 1;
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#2"]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.ready]); // untouched: not even labelled building
    open = false;
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#2", "acme/alpha#1"]);
  });

  it("F3.1: doesn't claim an issue again while its claim is waiting to start", async () => {
    const gh = memoryGitHub([issue("acme/alpha", 1, "2026-12-01T00:00:00Z")]);
    const q = deps(gh.github);
    const warnings: string[] = [];
    q.d.warn = (line) => { warnings.push(line); };
    let broken = true;
    q.d.ensureWorktree = async () => { if (broken) throw new Error("worktree add failed"); return "created"; };
    const factory = createFactory(config(2), q.d);
    await poll(factory);
    gh.issues[0]!.labels.push(LABELS.ready);
    broken = false;
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#1"]);
    expect(gh.edits).toEqual(["acme/alpha#1"]);
  });

  it("F3.3: leaves the labels of ready issues waiting for a slot unchanged", async () => {
    const gh = memoryGitHub([
      issue("acme/alpha", 1, "2026-12-01T00:00:00Z"),
      issue("acme/beta", 2, "2026-12-02T00:00:00Z"),
      issue("acme/beta", 3, "2026-12-03T00:00:00Z"),
    ]);
    gh.issues[2]!.labels.push("bug");
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    await poll(factory);
    await poll(factory);
    expect(gh.edits).toEqual(["acme/alpha#1"]);
    expect(gh.issues.slice(1).map((i) => i.labels)).toEqual([[LABELS.ready], [LABELS.ready, "bug"]]);
  });
});

describe("queue: only collaborators ready an issue", () => {
  it("F9.1: doesn't claim an issue readied by a user without write access; the slot goes to the next one", async () => {
    const gh = memoryGitHub(
      [issue("acme/alpha", 1, "2026-12-01T00:00:00Z"), issue("acme/alpha", 2, "2026-12-02T00:00:00Z")],
      { "acme/alpha#1": "mallory" },
    );
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#2"]);
    expect(gh.edits).toEqual(["acme/alpha#2"]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.ready]);
  });

  it("F9.2: comments once, marked, naming the label and who may add it, however many polls ignore it", async () => {
    const gh = memoryGitHub([issue("acme/alpha", 1, "2026-12-01T00:00:00Z")], { "acme/alpha#1": "mallory" });
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    for (let i = 0; i < 3; i++) await poll(factory);
    expect(gh.actorReads).toEqual(Array(3).fill("acme/alpha#1 q:ready"));
    expect(gh.comments).toHaveLength(1);
    expect(gh.comments[0]!.key).toBe("acme/alpha#1");
    expect(gh.comments[0]!.body).toContain("<!-- shipit-factory:untrusted-label -->");
    expect(gh.comments[0]!.body).toContain(`\`${LABELS.ready}\``);
    expect(gh.comments[0]!.body).toMatch(/collaborator with write access must add it/);
    expect(q.started).toEqual([]);
  });

  it("F9.3: claims an issue once a collaborator readies it again", async () => {
    const actors = { "acme/alpha#1": "mallory" };
    const gh = memoryGitHub([issue("acme/alpha", 1, "2026-12-01T00:00:00Z")], actors);
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    await poll(factory);
    expect(q.started).toEqual([]);
    actors["acme/alpha#1"] = "owner";
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#1"]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.building]);
  });

  it("F9.3: claims a collaborator's ready issue without the untrusted-label comment", async () => {
    const gh = memoryGitHub([issue("acme/alpha", 1, "2026-12-01T00:00:00Z")]);
    const q = deps(gh.github);
    await poll(createFactory(config(1), q.d));
    expect(q.started).toEqual(["acme/alpha#1"]);
    expect(gh.comments).toEqual([]);
  });

  it("F9.1/F9.3: an issue whose check can't be read isn't claimed, and doesn't stop the others; it's claimed once it can be read", async () => {
    for (const read of ["labelActor", "permission", "hasCommentWithMarker"] as const) {
      // #1 is oldest and readied by mallory (so a failed comment read matters too); #2 is the owner's.
      const gh = memoryGitHub(
        [issue("acme/alpha", 1, "2026-12-01T00:00:00Z"), issue("acme/alpha", 2, "2026-12-02T00:00:00Z")],
        { "acme/alpha#1": "mallory" },
      );
      const working = gh.github[read] as (...args: unknown[]) => Promise<unknown>;
      (gh.github as unknown as Record<string, unknown>)[read] = async (...args: unknown[]) => {
        // labelActor and hasCommentWithMarker get the issue second; permission gets #1's user.
        if (args[1] === 1 || args[1] === "mallory") throw new Error("gh: HTTP 502");
        return working(...args);
      };
      const q = deps(gh.github);
      const warnings: string[] = [];
      q.d.warn = (line) => { warnings.push(line); };
      const factory = createFactory(config(2), q.d);
      await poll(factory);
      expect(q.started, read).toEqual(["acme/alpha#2"]);
      expect(gh.edits, read).toEqual(["acme/alpha#2"]);
      expect(gh.comments, read).toEqual([]);
      expect(warnings, read).toEqual([expect.stringMatching(/^acme\/alpha#1 .*HTTP 502/)]);
      // Readable again, and readied by the owner this time: claimed.
      (gh.github as unknown as Record<string, unknown>)[read] = working;
      gh.github.labelActor = async () => "owner";
      await poll(factory);
      expect(q.started, read).toEqual(["acme/alpha#2", "acme/alpha#1"]);
    }
  });

  it("reads who added ready only for an issue about to be claimed, not one waiting for a slot", async () => {
    const gh = memoryGitHub([issue("acme/alpha", 1, "2026-12-01T00:00:00Z"), issue("acme/beta", 2, "2026-12-02T00:00:00Z")]);
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    await poll(factory);
    await poll(factory);
    expect(gh.actorReads).toEqual(["acme/alpha#1 q:ready"]);
  });
});

const request = (repo: string, number: number, createdAt: string): FakeIssue => ({ ...issue(repo, number, createdAt), labels: [LABELS.request] });

describe("queue: requests", () => {
  it("F2.1: claims a request in its turn in the shared oldest-first queue: building added, request kept, /buildkit #<n> run", async () => {
    const gh = memoryGitHub([
      issue("acme/alpha", 1, "2026-12-02T00:00:00Z"),
      request("acme/beta", 2, "2026-12-01T00:00:00Z"),
      request("acme/alpha", 3, "2026-12-03T00:00:00Z"),
    ]);
    const q = deps(gh.github);
    const factory = createFactory(config(1), q.d);
    await poll(factory);
    expect(q.started).toEqual(["acme/beta#2"]);
    expect(gh.issues[1]!.labels).toEqual([LABELS.request, LABELS.building]);
    expect(q.prompts.get("acme/beta#2")!.split("\n")[0]).toBe("/buildkit #2");
    expect(q.prompts.get("acme/beta#2")).toContain("You were called by an orchestrator");
    // trusted() checks the request label before the claim, and who last removed blocked (nobody, here).
    expect(gh.actorReads).toEqual([`acme/beta#2 ${LABELS.request}`, `acme/beta#2 ${LABELS.blocked} removed`]);
    // Still running: it keeps request, but isn't claimed again.
    await poll(factory);
    expect(q.started).toEqual(["acme/beta#2"]);
    q.end("acme/beta#2");
    await poll(factory);
    q.end("acme/alpha#1");
    await poll(factory);
    expect(q.started).toEqual(["acme/beta#2", "acme/alpha#1", "acme/alpha#3"]);
    expect(gh.issues[2]!.labels).toEqual([LABELS.request, LABELS.building]);
  });

  it("F2.1: doesn't claim a request that has building or blocked, or one a user without write access added", async () => {
    const gh = memoryGitHub(
      [
        { ...request("acme/alpha", 1, "2026-12-01T00:00:00Z"), labels: [LABELS.request, LABELS.blocked] },
        request("acme/alpha", 2, "2026-12-02T00:00:00Z"),
        request("acme/alpha", 3, "2026-12-03T00:00:00Z"),
      ],
      { "acme/alpha#2": "mallory" },
    );
    const q = deps(gh.github);
    const factory = createFactory(config(2), q.d);
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#3"]);
    expect(gh.edits).toEqual(["acme/alpha#3"]);
    expect(gh.comments.map((c) => c.key)).toEqual(["acme/alpha#2"]);
    expect(gh.comments[0]!.body).toContain(`\`${LABELS.request}\``);
    // A request labelled building after the start-up scan (not a leftover to resume) isn't claimed either.
    gh.issues.push({ ...request("acme/alpha", 4, "2026-11-30T00:00:00Z"), labels: [LABELS.request, LABELS.building] });
    await poll(factory);
    expect(q.started).toEqual(["acme/alpha#3"]);
    expect(gh.edits).toEqual(["acme/alpha#3"]);
  });

  it("F7.4: doesn't claim an issue with more than one of ready, request, spec, plan, tracking; one marked comment naming them, across polls", async () => {
    const gh = memoryGitHub([
      { ...issue("acme/alpha", 1, "2026-12-01T00:00:00Z"), labels: [LABELS.ready, LABELS.request] },
      { ...issue("acme/alpha", 2, "2026-12-02T00:00:00Z"), labels: [LABELS.request, LABELS.spec, "bug"] },
      issue("acme/alpha", 3, "2026-12-03T00:00:00Z"),
    ]);
    const q = deps(gh.github);
    const factory = createFactory(config(3), q.d);
    for (let i = 0; i < 2; i++) await poll(factory);
    expect(q.started).toEqual(["acme/alpha#3"]);
    expect(gh.edits).toEqual(["acme/alpha#3"]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.ready, LABELS.request]);
    expect(gh.comments.map((c) => c.key)).toEqual(["acme/alpha#1", "acme/alpha#2"]);
    for (const c of gh.comments) expect(c.body).toContain("<!-- shipit-factory:conflict -->");
    expect(gh.comments[0]!.body).toContain(`\`${LABELS.ready}\``);
    expect(gh.comments[0]!.body).toContain(`\`${LABELS.request}\``);
    expect(gh.comments[1]!.body).toContain(`\`${LABELS.spec}\``);
    expect(gh.comments[1]!.body).not.toContain("bug");
  });

  it("F7.4: comments on a conflict between spec and tracking, and runs neither; tracking alone never runs (F8.4)", async () => {
    const gh = memoryGitHub([
      { ...issue("acme/alpha", 1, "2026-12-01T00:00:00Z"), labels: [LABELS.spec, LABELS.tracking] },
      { ...issue("acme/alpha", 2, "2026-12-02T00:00:00Z"), labels: [LABELS.tracking] },
    ]);
    const q = deps(gh.github);
    const factory = createFactory(config(3), q.d);
    for (let i = 0; i < 2; i++) await poll(factory);
    expect(q.started).toEqual([]);
    expect(gh.edits).toEqual([]);
    expect(gh.comments.map((c) => c.key)).toEqual(["acme/alpha#1"]);
    expect(gh.comments[0]!.body).toContain("<!-- shipit-factory:conflict -->");
    expect(gh.comments[0]!.body).toContain(`\`${LABELS.spec}\``);
    expect(gh.comments[0]!.body).toContain(`\`${LABELS.tracking}\``);
  });

  it("F9.1: retries a request whose blocked label was removed only if a collaborator removed it; once comments otherwise", async () => {
    const gh = memoryGitHub(
      [request("acme/alpha", 1, "2026-12-01T00:00:00Z"), request("acme/alpha", 2, "2026-12-02T00:00:00Z")],
      { "acme/alpha#1 removed": "mallory", "acme/alpha#2 removed": "owner" },
    );
    const q = deps(gh.github);
    const factory = createFactory(config(3), q.d);
    for (let i = 0; i < 2; i++) await poll(factory);
    expect(q.started).toEqual(["acme/alpha#2"]);
    expect(gh.edits).toEqual(["acme/alpha#2"]);
    expect(gh.issues[0]!.labels).toEqual([LABELS.request]);
    expect(gh.comments.map((c) => c.key)).toEqual(["acme/alpha#1"]);
    expect(gh.comments[0]!.body).toContain("<!-- shipit-factory:untrusted-label -->");
    expect(gh.comments[0]!.body).toContain(`\`${LABELS.blocked}\``);
    expect(gh.comments[0]!.body).toMatch(/collaborator with write access/);
  });
});
