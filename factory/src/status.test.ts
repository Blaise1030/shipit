import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue, SubIssue } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import type { RunResult } from "./runner.ts";
import { attachStatus, claimStatus, currentState, releaseStatus, renderStatus, statusCommand, writeStatus, type StatusFile } from "./status.ts";

const LABELS = { ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review" };
const HEALTHY_FILES: Record<string, string> = {
  "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
  "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
};

type Fixture = Issue & { repo: string; labels: string[] };
const issue = (repo: string, number: number, title: string, createdAt: string, labels: string[]): Fixture =>
  ({ repo, number, title, body: "", createdAt, labels });

function config(over: Partial<FactoryConfig> = {}): FactoryConfig {
  return {
    pollIntervalSeconds: 45, concurrency: 1, runTimeoutMinutes: 90, worktreeRoot: "/wt", logDir: "/logs",
    models: {}, labels: LABELS, allowedTools: ["Read"], ui: { port: 0 },
    repos: [{ github: "acme/alpha", path: "/src/alpha" }, { github: "acme/beta", path: "/src/beta" }],
    ...over,
  };
}

/** GitHub as issues in memory across repos; listing `repo label` in `failing` throws. `subs`: each `repo#n`'s sub-issues. `actors`: who added `repo#n label` (default `owner`, an admin; anyone else reads). */
function memoryGitHub(issues: Fixture[], failing: string[] = [], subs: Record<string, SubIssue[]> = {}, actors: Record<string, string> = {}): GitHub {
  return {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(repo, label) {
      if (failing.includes(`${repo} ${label}`)) throw new Error(`gh: can't reach ${repo}`);
      return issues.filter((i) => i.repo === repo && i.labels.includes(label));
    },
    async setLabels(repo, number, add, remove) {
      const i = issues.find((x) => x.repo === repo && x.number === number)!;
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add];
    },
    linkedPr: async () => null, comment: async () => {}, hasCommentWithMarker: async () => false,
    missingLabels: async () => [], createLabels: async () => {}, createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async (repo, n) => subs[`${repo}#${n}`] ?? [], closeIssue: async () => {}, addSubIssue: async () => {},
    labelActor: async (repo, n, label) => actors[`${repo}#${n} ${label}`] ?? "owner", permission: async (_repo, user) => (user === "owner" ? "admin" : "read"),
    viewer: async () => "owner", comments: async () => [],
  };
}

function deps(github: GitHub): PollDeps {
  return {
    github,
    fetchDefaultTip: async () => "abc123",
    readAtCommit: async (_c, _commit, path) => HEALTHY_FILES[path] ?? null,
    ensureWorktree: async () => "created",
    startRun: (req) => ({ result: new Promise<RunResult>(() => {}), logFile: `/logs/issue-${req.issue}.jsonl`, stop() {} }),
    log: () => {},
    warn: () => {},
  };
}

let dir: string;
let path: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "shipit-status-")));
  path = join(dir, ".shipit", "status.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const read = () => JSON.parse(readFileSync(path, "utf8")) as StatusFile;
const alive = (live: number[]) => (pid: number) => live.includes(pid);

describe("F6.1: each poll writes what the factory is doing, and status prints it", () => {
  it("lists per repo its state and its running, queued (oldest first), blocked and in-review issues", async () => {
    const github = memoryGitHub([
      issue("acme/beta", 9, "Oldest ready", "2026-12-01T00:00:00Z", [LABELS.ready]),
      issue("acme/alpha", 5, "Later ready", "2026-12-04T00:00:00Z", [LABELS.ready]),
      issue("acme/alpha", 3, "Earlier ready", "2026-12-03T00:00:00Z", [LABELS.ready]),
      issue("acme/beta", 8, "Newest ready", "2026-12-05T00:00:00Z", [LABELS.ready]),
      issue("acme/alpha", 6, "Needs an answer", "2026-12-01T00:00:00Z", [LABELS.blocked]),
      issue("acme/beta", 7, "Has a PR", "2026-12-01T00:00:00Z", [LABELS.inReview]),
    ]);
    const f = createFactory(config(), deps(github));
    const claim = claimStatus(path, { pid: 4242, now: new Date("2026-12-10T10:00:00Z"), alive: alive([]) });
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    attachStatus(f, claim.holder);

    await poll(f);

    const s = read();
    expect(s.pid).toBe(4242);
    expect(s.startedAt).toBe("2026-12-10T10:00:00.000Z");
    expect(Date.parse(s.lastPollAt!)).not.toBeNaN();
    expect(s.repos.map((r) => [r.github, r.state])).toEqual([["acme/alpha", "watching"], ["acme/beta", "watching"]]);
    const [alpha, beta] = s.repos;
    // The one slot went to the oldest ready issue across repos: beta#9.
    expect(beta!.running.map((r) => [r.number, r.title, r.logFile])).toEqual([[9, "Oldest ready", "/logs/issue-9.jsonl"]]);
    expect(Date.parse(beta!.running[0]!.startedAt!)).not.toBeNaN();
    expect(alpha!.running).toEqual([]);
    expect(alpha!.queued).toEqual([{ number: 3, title: "Earlier ready" }, { number: 5, title: "Later ready" }]);
    expect(beta!.queued).toEqual([{ number: 8, title: "Newest ready" }]);
    expect(alpha!.blocked).toEqual([{ number: 6, title: "Needs an answer" }]);
    expect(beta!.blocked).toEqual([]);
    expect(beta!.inReview).toEqual([{ number: 7, title: "Has a PR" }]);
    expect(alpha!.inReview).toEqual([]);
  });

  it("keeps a run's start time across polls, so its elapsed time grows", async () => {
    const github = memoryGitHub([issue("acme/alpha", 1, "Long run", "2026-12-01T00:00:00Z", [LABELS.ready])]);
    const f = createFactory(config(), deps(github));
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await poll(f);
    const first = read().repos[0]!.running[0]!.startedAt;
    const firstPoll = read().lastPollAt!;
    await new Promise((r) => setTimeout(r, 15));
    await poll(f);
    expect(read().repos[0]!.running[0]!.startedAt).toBe(first);
    expect(Date.parse(read().lastPollAt!)).toBeGreaterThan(Date.parse(firstPoll));
  });

  it("shows an issue labelled both blocked and ready only as queued: it is waiting to be retried", async () => {
    const github = memoryGitHub([
      issue("acme/alpha", 1, "Running", "2026-12-01T00:00:00Z", [LABELS.ready]),
      issue("acme/alpha", 2, "Retry me", "2026-12-02T00:00:00Z", [LABELS.blocked, LABELS.ready]),
    ]);
    const f = createFactory(config({ repos: [{ github: "acme/alpha", path: "/src/alpha" }] }), deps(github));
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await poll(f);
    const [alpha] = read().repos;
    expect(alpha!.queued).toEqual([{ number: 2, title: "Retry me" }]);
    expect(alpha!.blocked).toEqual([]);
  });

  it("writes each repo's state from the health check, not just watching", async () => {
    const github = memoryGitHub([issue("acme/beta", 2, "Waits on init", "2026-12-01T00:00:00Z", [LABELS.ready])]);
    const d = deps(github);
    // acme/beta has no SDLC doc at its fetched tip: it needs /shipkit init.
    d.readAtCommit = async (clone, _commit, path) => (clone === "/src/beta" ? null : HEALTHY_FILES[path] ?? null);
    const f = createFactory(config(), d);
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await poll(f);
    expect(read().repos.map((r) => [r.github, r.state])).toEqual([["acme/alpha", "watching"], ["acme/beta", "needs /shipkit init"]]);
  });

  it("still lists the other repos when one repo's issues can't be listed, and says why for that one", async () => {
    const github = memoryGitHub([issue("acme/alpha", 4, "Fine", "2026-12-01T00:00:00Z", [LABELS.inReview])], [`acme/beta ${LABELS.blocked}`]);
    const f = createFactory(config(), deps(github));
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await poll(f);
    const [alpha, beta] = read().repos;
    expect(alpha!.inReview).toEqual([{ number: 4, title: "Fine" }]);
    expect(beta!.error).toMatch(/can't reach acme\/beta/);
  });

  it("prints each repo's state and its issues under Running (elapsed, log), Queued, Blocked, In review and Stages", () => {
    const file: StatusFile = {
      pid: 77, startedAt: "2026-12-10T09:00:00.000Z", lastPollAt: "2026-12-10T09:59:50.000Z",
      repos: [
        {
          github: "acme/alpha", state: "watching",
          running: [
            { number: 1, title: "Build it", startedAt: "2026-12-10T08:58:30.000Z", logFile: "/logs/acme-alpha/issue-1.jsonl" },
            { number: 2, title: "Left building", startedAt: null, logFile: null },
          ],
          queued: [{ number: 3, title: "First up" }, { number: 4, title: "Second" }],
          blocked: [{ number: 5, title: "Stuck" }],
          inReview: [],
        },
        { github: "acme/beta", state: "can't check: fetch failed", running: [], queued: [], blocked: [], inReview: [], error: "gh: down" },
      ],
    };
    expect(renderStatus(file, new Date("2026-12-10T10:00:00.000Z"))).toBe(
      [
        "shipit-factory running (pid 77) since 2026-12-10T09:00:00.000Z; last poll 10s ago",
        "",
        "acme/alpha  watching",
        "  Running:",
        "    #1 Build it (1h 1m 30s), log /logs/acme-alpha/issue-1.jsonl",
        "    #2 Left building (not started)",
        "  Queued:",
        "    #3 First up",
        "    #4 Second",
        "  Blocked:",
        "    #5 Stuck",
        "  In review: none",
        "  Stages: none",
        "",
        "acme/beta  can't check: fetch failed",
        "  can't list issues: gh: down",
        "  Running: none",
        "  Queued: none",
        "  Blocked: none",
        "  In review: none",
        "  Stages: none",
        "",
      ].join("\n"),
    );
  });

  it("says no poll has run yet before the first poll", () => {
    const file: StatusFile = { pid: 77, startedAt: "2026-12-10T09:59:58.000Z", lastPollAt: null, repos: [] };
    expect(renderStatus(file, new Date("2026-12-10T10:00:00.000Z"))).toBe(
      "shipit-factory running (pid 77) since 2026-12-10T09:59:58.000Z; no poll yet\n",
    );
  });
});

describe("F12.1: status lists each request and feature with its stage and what it waits for", () => {
  const sub = (number: number, state: SubIssue["state"], labels: string[] = []): SubIssue => ({ repo: "acme/alpha", number, state, labels, body: "" });

  /** One poll of acme/alpha holding `issues` (with `subs` as sub-issues), then the stage lines it wrote. */
  async function stagesAfterPoll(issues: Fixture[], subs: Record<string, SubIssue[]> = {}, concurrency = 1, actors: Record<string, string> = {}) {
    const f = createFactory(config({ concurrency, repos: [{ github: "acme/alpha", path: "/src/alpha" }] }), deps(memoryGitHub(issues, [], subs, actors)));
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await poll(f);
    return read().repos[0]!.stages!;
  }

  it("says running for each stage's issue the factory is running", async () => {
    const stages = await stagesAfterPoll([
      issue("acme/alpha", 1, "Export", "2026-12-01T00:00:00Z", [LABELS.request]),
      issue("acme/alpha", 2, "Dark mode", "2026-12-02T00:00:00Z", [LABELS.spec]),
    ], {}, 2);
    expect(stages).toEqual([
      { number: 1, title: "Export", stage: "request", wait: "running" },
      { number: 2, title: "Dark mode", stage: "spec", wait: "running" },
    ]);
  });

  it("says a free slot for a runnable request or spec while every slot is taken", async () => {
    const stages = await stagesAfterPoll([
      issue("acme/alpha", 1, "Older ready", "2026-12-01T00:00:00Z", [LABELS.ready]),
      issue("acme/alpha", 2, "Import", "2026-12-02T00:00:00Z", [LABELS.request]),
      issue("acme/alpha", 3, "Dark mode", "2026-12-03T00:00:00Z", [LABELS.spec]),
    ]);
    expect(stages).toEqual([
      { number: 2, title: "Import", stage: "request", wait: "waits for a free slot" },
      { number: 3, title: "Dark mode", stage: "spec", wait: "waits for a free slot" },
    ]);
  });

  it("says questions, naming the open question and the closed one nobody marked answered", async () => {
    const stages = await stagesAfterPoll(
      [
        issue("acme/alpha", 2, "Export", "2026-12-01T00:00:00Z", [LABELS.request]),
        issue("acme/alpha", 3, "Dark mode", "2026-12-02T00:00:00Z", [LABELS.spec]),
      ],
      {
        "acme/alpha#2": [sub(4, "OPEN", [LABELS.question])],
        "acme/alpha#3": [sub(9, "CLOSED", [LABELS.question]), sub(8, "OPEN", [LABELS.question]), sub(7, "CLOSED", [LABELS.question, LABELS.answered])],
      },
    );
    expect(stages).toEqual([
      { number: 2, title: "Export", stage: "request", wait: "waits for questions #4" },
      { number: 3, title: "Dark mode", stage: "spec", wait: "waits for questions #8, #9" },
    ]);
  });

  it("says blocked for a blocked stage, even with an open question", async () => {
    const stages = await stagesAfterPoll(
      [issue("acme/alpha", 4, "Sync", "2026-12-01T00:00:00Z", [LABELS.spec, LABELS.blocked])],
      { "acme/alpha#4": [sub(8, "OPEN", [LABELS.question])] },
    );
    expect(stages).toEqual([{ number: 4, title: "Sync", stage: "spec", wait: "blocked" }]);
  });

  it("says your approval, naming the document, for a spec or plan awaiting approval", async () => {
    const stages = await stagesAfterPoll([
      issue("acme/alpha", 5, "Themes", "2026-12-01T00:00:00Z", [LABELS.spec, LABELS.awaitingApproval]),
      issue("acme/alpha", 6, "Search", "2026-12-02T00:00:00Z", [LABELS.plan, LABELS.awaitingApproval]),
    ]);
    expect(stages).toEqual([
      { number: 5, title: "Themes", stage: "spec", wait: "waits for your approval (spec)" },
      { number: 6, title: "Search", stage: "plan", wait: "waits for your approval (plan)" },
    ]);
  });

  it("says a free slot, not your approval, once a collaborator set the gate: a revise, an approved plan, a plan to draft", async () => {
    const { spec, plan, awaitingApproval: wait, approved, changesRequested } = LABELS;
    const stages = await stagesAfterPoll(
      [
        // The one slot goes to the oldest ready issue, so none of these runs this poll.
        issue("acme/alpha", 1, "Older ready", "2026-11-01T00:00:00Z", [LABELS.ready]),
        issue("acme/alpha", 5, "Themes", "2026-12-01T00:00:00Z", [spec, wait, changesRequested]),
        issue("acme/alpha", 6, "Search", "2026-12-02T00:00:00Z", [plan, wait, approved, changesRequested]),
        issue("acme/alpha", 7, "Export", "2026-12-03T00:00:00Z", [plan, wait, approved]),
        issue("acme/alpha", 8, "Import", "2026-12-04T00:00:00Z", [plan]),
        // A gate from a user without write access doesn't count: the document still waits for the owner.
        issue("acme/alpha", 9, "Sync", "2026-12-05T00:00:00Z", [spec, wait, approved]),
        issue("acme/alpha", 10, "Share", "2026-12-06T00:00:00Z", [plan, wait, changesRequested]),
        // An untrusted change request counts as absent: a collaborator's approval still runs the plan.
        issue("acme/alpha", 11, "Print", "2026-12-07T00:00:00Z", [plan, wait, approved, changesRequested]),
      ],
      {},
      1,
      { [`acme/alpha#9 ${approved}`]: "mallory", [`acme/alpha#10 ${changesRequested}`]: "mallory", [`acme/alpha#11 ${changesRequested}`]: "mallory" },
    );
    expect(stages.map((s) => [s.number, s.stage, s.wait])).toEqual([
      [5, "spec", "waits for a free slot"],
      [6, "plan", "waits for a free slot"],
      [7, "plan", "waits for a free slot"],
      [8, "plan", "waits for a free slot"],
      [9, "spec", "waits for your approval (spec)"],
      [10, "plan", "waits for your approval (plan)"],
      [11, "plan", "waits for a free slot"],
    ]);
  });

  it("says which slices a tracking feature waits for and how many are closed, leaving its questions out", async () => {
    const stages = await stagesAfterPoll(
      [issue("acme/alpha", 5, "Search", "2026-12-01T00:00:00Z", [LABELS.tracking])],
      { "acme/alpha#5": [sub(13, "OPEN"), sub(10, "CLOSED"), sub(9, "CLOSED", [LABELS.question]), sub(11, "CLOSED"), sub(12, "OPEN", [LABELS.ready])] },
    );
    expect(stages).toEqual([{ number: 5, title: "Search", stage: "tracking", wait: "waits for slices #12, #13 (2 of 4 closed)" }]);
  });

  it("says no slices yet for a tracking feature with no slice sub-issues", async () => {
    const stages = await stagesAfterPoll(
      [issue("acme/alpha", 5, "Search", "2026-12-01T00:00:00Z", [LABELS.tracking])],
      { "acme/alpha#5": [sub(9, "CLOSED", [LABELS.question])] },
    );
    expect(stages).toEqual([{ number: 5, title: "Search", stage: "tracking", wait: "waits for slices: none yet" }]);
  });

  it("says which labels conflict for an issue the queue won't claim for having more than one (rule 4)", async () => {
    const stages = await stagesAfterPoll([issue("acme/alpha", 2, "Both", "2026-12-01T00:00:00Z", [LABELS.request, LABELS.spec])]);
    expect(stages).toEqual([{ number: 2, title: "Both", stage: "request", wait: `conflicting labels ${LABELS.request}, ${LABELS.spec}: remove all but one` }]);
  });

  it("says it can't tell for one feature whose sub-issues can't be listed, and still lists the rest", async () => {
    const github = memoryGitHub([
      issue("acme/alpha", 4, "Has a PR", "2026-12-01T00:00:00Z", [LABELS.inReview]),
      issue("acme/alpha", 5, "Search", "2026-12-02T00:00:00Z", [LABELS.tracking]),
      issue("acme/alpha", 6, "Sync", "2026-12-03T00:00:00Z", [LABELS.spec, LABELS.blocked]),
    ]);
    github.subIssues = async (_repo, n) => { if (n === 5) throw new Error("gh: down\nmore detail"); return []; };
    const f = createFactory(config({ repos: [{ github: "acme/alpha", path: "/src/alpha" }] }), deps(github));
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await poll(f);
    const [alpha] = read().repos;
    expect(alpha!.error).toBeUndefined();
    expect(alpha!.inReview).toEqual([{ number: 4, title: "Has a PR" }]);
    expect(alpha!.stages).toEqual([
      { number: 5, title: "Search", stage: "tracking", wait: "can't tell: gh: down" },
      { number: 6, title: "Sync", stage: "spec", wait: "blocked" },
    ]);
  });

  it("F2.1, F6.1: the poll keeps the graph state in memory, each request with every question, for one sub-issue list per request", async () => {
    const issues = [
      issue("acme/alpha", 3, "Dark mode", "2026-12-02T00:00:00Z", [LABELS.spec]),
      // waitOf returns before reading questions for a blocked stage: the graph still lists its question.
      issue("acme/alpha", 4, "Sync", "2026-12-03T00:00:00Z", [LABELS.spec, LABELS.blocked]),
      issue("acme/alpha", 5, "Search", "2026-12-04T00:00:00Z", [LABELS.tracking]),
    ];
    const github = memoryGitHub(issues, [], {
      "acme/alpha#3": [sub(7, "CLOSED", [LABELS.question, LABELS.answered])],
      "acme/alpha#4": [sub(8, "OPEN", [LABELS.question])],
      "acme/alpha#5": [sub(10, "CLOSED", [LABELS.question]), sub(11, "OPEN")],
    });
    const listed: number[] = [];
    const subIssues = github.subIssues;
    github.subIssues = async (repo, n) => { listed.push(n); return subIssues(repo, n); };
    // #3's question is answered, so #3 runs: waitOf says running without reading its questions.
    const f = createFactory(config({ repos: [{ github: "acme/alpha", path: "/src/alpha" }] }), deps(github));
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    expect(currentState(f)).toBeNull();
    await poll(f);

    const state = currentState(f)!;
    expect(state.lastPollAt).toBe(read().lastPollAt);
    expect(state.rows.map((r) => [r.issue, r.nodes.map((n) => `${n.label}:${n.state}`)])).toEqual([
      [3, ["Request:done", "Question #7:done", "Spec:running", "Plan:next"]],
      [4, ["Request:done", "Question #8:yourTurn", "Spec:blocked", "Plan:next"]],
      [5, ["Request:done", "Question #10:done", "Spec:done", "Plan:done", "Slice #11:waiting", "PR:next"]],
    ]);
    // The status step alone: each request's sub-issues are listed once, whether waitOf read them (tracking) or returned early.
    listed.length = 0;
    await writeStatus(f);
    expect(listed.sort()).toEqual([3, 4, 5]);
    expect(currentState(f)!.rows).toEqual(state.rows);
  });

  it("prints the stage lines under Stages, each with its stage and wait", () => {
    const file: StatusFile = {
      pid: 77, startedAt: "2026-12-10T09:00:00.000Z", lastPollAt: "2026-12-10T09:59:50.000Z",
      repos: [{
        github: "acme/alpha", state: "watching", running: [], queued: [], blocked: [], inReview: [],
        stages: [
          { number: 1, title: "Export", stage: "request", wait: "running" },
          { number: 3, title: "Dark mode", stage: "spec", wait: "waits for questions #8" },
          { number: 4, title: "Sync", stage: "spec", wait: "blocked" },
          { number: 5, title: "Search", stage: "tracking", wait: "waits for slices #12 (2 of 3 closed)" },
          { number: 6, title: "Themes", stage: "spec", wait: "can't tell: gh: down" },
          { number: 7, title: "Import", stage: "request", wait: "waits for a free slot" },
          { number: 8, title: "Search plan", stage: "plan", wait: "waits for your approval (plan)" },
        ],
      }],
    };
    const out = renderStatus(file, new Date("2026-12-10T10:00:00.000Z")).split("\n");
    const at = out.indexOf("  Stages:");
    expect(out.slice(at, at + 8)).toEqual([
      "  Stages:",
      "    #1 Export (request): running",
      "    #3 Dark mode (spec): waits for questions #8",
      "    #4 Sync (spec): blocked",
      "    #5 Search (tracking): waits for slices #12 (2 of 3 closed)",
      "    #6 Themes (spec): can't tell: gh: down",
      "    #7 Import (request): waits for a free slot",
      "    #8 Search plan (plan): waits for your approval (plan)",
    ]);
  });
});

describe("F6.2: status when no factory is running", () => {
  it("says it isn't running and exits non-zero when there is no status file", () => {
    const out = statusCommand(path, new Date(), alive([]));
    expect(out.code).not.toBe(0);
    expect(out.stdout).toBe("");
    expect(out.stderr).toMatch(/isn't running/);
  });

  it("says it isn't running and exits non-zero when the file's pid is dead", () => {
    const claim = claimStatus(path, { pid: 31337, now: new Date(), alive: alive([]) });
    expect(claim.ok).toBe(true);
    const out = statusCommand(path, new Date(), alive([]));
    expect(out.code).not.toBe(0);
    expect(out.stderr).toMatch(/isn't running/);
  });

  it("prints the status and exits 0 when the file's pid is alive", () => {
    claimStatus(path, { pid: 31337, now: new Date("2026-12-10T09:00:00Z"), alive: alive([]) });
    const out = statusCommand(path, new Date("2026-12-10T10:00:00Z"), alive([31337]));
    expect(out).toEqual({ code: 0, stdout: "shipit-factory running (pid 31337) since 2026-12-10T09:00:00.000Z; no poll yet\n", stderr: "" });
  });

  it("says it isn't running when the status file isn't readable JSON", () => {
    claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    writeFileSync(path, "{ not json");
    const out = statusCommand(path, new Date(), () => true);
    expect(out.code).not.toBe(0);
    expect(out.stderr).toMatch(/isn't running/);
  });
});

describe("F6.3: one factory at a time", () => {
  it("refuses a second claim while the holder's pid is alive, and leaves its file alone", () => {
    expect(claimStatus(path, { pid: 100, now: new Date(), alive: alive([]) }).ok).toBe(true);
    const before = readFileSync(path, "utf8");
    const second = claimStatus(path, { pid: 200, now: new Date(), alive: alive([100]) });
    expect(second).toEqual({ ok: false, pid: 100 });
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("takes over a status file whose pid is dead", () => {
    claimStatus(path, { pid: 100, now: new Date(), alive: alive([]) });
    const second = claimStatus(path, { pid: 200, now: new Date(), alive: alive([]) });
    expect(second.ok).toBe(true);
    expect(read().pid).toBe(200);
  });

  it("takes over a status file that isn't readable JSON", () => {
    claimStatus(path, { pid: 100, now: new Date(), alive: alive([]) });
    writeFileSync(path, "");
    expect(claimStatus(path, { pid: 200, now: new Date(), alive: () => true }).ok).toBe(true);
    expect(read().pid).toBe(200);
  });

  it("removes the file on release only while it is still the holder's", () => {
    const first = claimStatus(path, { pid: 100, now: new Date(), alive: alive([]) });
    if (!first.ok) throw new Error("claim failed");
    claimStatus(path, { pid: 200, now: new Date(), alive: alive([]) }); // 100 died; 200 took over
    releaseStatus(first.holder);
    expect(read().pid).toBe(200);
    const second = claimStatus(path, { pid: 300, now: new Date(), alive: alive([200]) });
    expect(second.ok).toBe(false);
  });

  it("removes the holder's own file on release", () => {
    const claim = claimStatus(path, { pid: 100, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    releaseStatus(claim.holder);
    expect(existsSync(path)).toBe(false);
  });

  // Real processes, real pids: several starts racing for the same file.
  const STATUS_TS = fileURLToPath(new URL("./status.ts", import.meta.url));
  const CONTENDER = `
    import { existsSync } from "node:fs";
    const { claimStatus, isAlive } = await import(${JSON.stringify(STATUS_TS)});
    const [path, go] = process.argv.slice(1);
    while (!existsSync(go)) await new Promise((r) => setTimeout(r, 2));
    // A slow liveness check holds the gap between reading the file and acting on it open,
    // so the contenders really overlap there.
    const slowAlive = (pid) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30); return isAlive(pid); };
    const claim = claimStatus(path, { alive: slowAlive });
    process.stdout.write(claim.ok ? "won" : "lost");
    // Stay alive, so a later contender sees a live holder rather than a dead one.
    await new Promise((r) => setTimeout(r, 1500));
  `;
  async function race(n: number): Promise<string[]> {
    const go = join(dir, "go");
    const runs = Array.from({ length: n }, () => new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", CONTENDER, path, go], { stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (c: string) => { out += c; });
      child.on("error", reject);
      child.on("close", () => resolve(out));
    }));
    await new Promise((r) => setTimeout(r, 400)); // let every contender reach the barrier
    writeFileSync(go, "");
    return Promise.all(runs);
  }
  /** A pid that was alive and has now exited. */
  async function deadPid(): Promise<number> {
    const child = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => child.on("close", r));
    return child.pid!;
  }

  it("lets exactly one of several racing starts claim a fresh status file", async () => {
    const results = await race(6);
    expect(results.filter((r) => r === "won")).toHaveLength(1);
    expect(results.filter((r) => r === "lost")).toHaveLength(5);
  }, 15_000);

  it("lets exactly one of several racing starts take over a stale status file", async () => {
    const pid = await deadPid();
    claimStatus(path, { pid, now: new Date(), alive: alive([]) });
    const results = await race(6);
    expect(results.filter((r) => r === "won")).toHaveLength(1);
    expect(results.filter((r) => r === "lost")).toHaveLength(5);
  }, 15_000);
});

describe("part 3 slice 3: the graph's slice lanes and issue rows come from the status step's reads", () => {
  const A = "acme/alpha";
  const B = "acme/beta";
  const sub = (repo: string, number: number, state: SubIssue["state"], labels: string[] = [], body = ""): SubIssue =>
    ({ repo, number, state, labels, body, title: `Slice ${number}`, createdAt: `2026-12-0${number % 9 + 1}T00:00:00Z` });
  const linked: Record<string, { url: string; state: "OPEN" | "MERGED" | "CLOSED" }> = {
    [`${A}#12`]: { url: `https://github.com/${A}/pull/42`, state: "OPEN" },
    [`${A}#21`]: { url: `https://github.com/${A}/pull/43`, state: "OPEN" },
    [`${B}#3`]: { url: `https://github.com/${B}/pull/7`, state: "OPEN" },
  };

  /** alpha: tracking #5 with slices in each state (one in beta), a blocked spec, a waiting spec, and issue rows; beta: its slice in review. */
  function fixture() {
    const issues = [
      issue(A, 5, "Search", "2026-12-01T00:00:00Z", [LABELS.tracking]),
      issue(A, 6, "Sync", "2026-12-01T01:00:00Z", [LABELS.spec, LABELS.blocked]),
      issue(A, 7, "Import", "2026-12-01T02:00:00Z", [LABELS.spec]),
      issue(A, 12, "Slice 12", "2026-12-04T00:00:00Z", [LABELS.inReview]),
      issue(A, 13, "Slice 13", "2026-12-05T00:00:00Z", [LABELS.blocked]),
      issue(A, 14, "Slice 14", "2026-12-06T00:00:00Z", [LABELS.ready]),
      issue(A, 20, "Ready", "2026-12-02T00:00:00Z", [LABELS.ready]),
      issue(A, 21, "Reviewing", "2026-12-02T01:00:00Z", [LABELS.inReview]),
      issue(A, 22, "Building", "2026-12-02T02:00:00Z", [LABELS.building]),
      issue(A, 23, "Stuck", "2026-12-02T03:00:00Z", [LABELS.blocked]),
      issue(A, 24, "Retrying", "2026-12-02T04:00:00Z", [LABELS.blocked, LABELS.ready]),
      issue(B, 3, "Slice in beta", "2026-12-03T00:00:00Z", [LABELS.inReview]),
    ];
    const github = memoryGitHub(issues, [], {
      [`${A}#5`]: [
        sub(A, 9, "CLOSED", [LABELS.question]), sub(A, 11, "CLOSED"), sub(A, 12, "OPEN", [LABELS.inReview]), sub(A, 13, "OPEN", [LABELS.blocked]),
        sub(A, 14, "OPEN", [LABELS.ready]), sub(A, 15, "OPEN", [], "Blocked by: #13, #14"), sub(A, 16, "OPEN"), sub(B, 3, "OPEN", [LABELS.inReview]),
      ],
      [`${A}#7`]: [sub(A, 8, "OPEN", [LABELS.question])],
    });
    const calls: string[] = [];
    const { issuesWithLabel, subIssues } = github;
    github.issuesWithLabel = async (repo, label, s) => { calls.push(`list ${repo} ${label}`); return issuesWithLabel(repo, label, s); };
    github.subIssues = async (repo, n) => { calls.push(`subs ${repo}#${n}`); return subIssues(repo, n); };
    github.linkedPr = async (repo, n) => { calls.push(`pr ${repo}#${n}`); return linked[`${repo}#${n}`] ?? null; };
    // Every other method is recorded too, so a read the graph adds can't go unseen.
    for (const name of Object.keys(github) as (keyof GitHub)[]) {
      if (["issuesWithLabel", "subIssues", "linkedPr"].includes(name)) continue;
      const real = github[name] as (...args: unknown[]) => Promise<unknown>;
      (github as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => { calls.push(`${name} ${args.join(" ")}`); return real(...args); };
    }
    const f = createFactory(config(), deps(github));
    const claim = claimStatus(path, { pid: 1, now: new Date(), alive: alive([]) });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    return { f, calls };
  }

  const lane = (state: ReturnType<typeof currentState>, id: string) =>
    state!.rows.find((r) => r.id === id)!.nodes.map((n) => `${n.label}:${n.state}${n.wait ? ` (${n.wait})` : ""}`);

  it("F6.4: a poll's state costs one sub-issue list per request whose waitOf returned early, one linked-PR read per open slice and per issue row in review, and nothing else", async () => {
    const { f, calls } = fixture();
    await writeStatus(f);
    // Every label list is one the status step makes anyway: no extra lists for the graph.
    const lists = ["ready", "request", "spec", "plan", "tracking", "building", "blocked", "inReview"].map((k) => LABELS[k as keyof typeof LABELS]);
    expect(calls.filter((c) => c.startsWith("list ")).sort()).toEqual([...lists.map((l) => `list ${A} ${l}`), ...lists.map((l) => `list ${B} ${l}`)].sort());
    // #5's list is waitOf's (tracking), reused; #6 is blocked, so waitOf returned early: one list; #7's is waitOf's (its questions).
    expect(calls.filter((c) => c.startsWith("subs ")).sort()).toEqual([`subs ${A}#5`, `subs ${A}#6`, `subs ${A}#7`]);
    // Open slices #12–#16 and beta's #3 (once, though beta lists it in review too); issue row #21 in review. Not closed #11, nor #20, #22–#24.
    expect(calls.filter((c) => c.startsWith("pr ")).sort()).toEqual(
      [`pr ${A}#12`, `pr ${A}#13`, `pr ${A}#14`, `pr ${A}#15`, `pr ${A}#16`, `pr ${A}#21`, `pr ${B}#3`].sort(),
    );
    // Nothing else: no other GitHub read or write.
    expect(calls.filter((c) => !/^(list|subs|pr) /.test(c))).toEqual([]);
  });

  it("F2.1a, F2.2: a tracking request's slices become its lanes, in whichever repo; other open issues become issue rows", async () => {
    const { f } = fixture();
    await writeStatus(f);
    const state = currentState(f);
    expect(state!.rows.map((r) => r.id)).toEqual([
      `${A}#5`, `${A}#6`, `${A}#7`, `${A}#20`, `${A}#21`, `${A}#22`, `${A}#23`, `${A}#24`,
    ]);
    expect(lane(state, `${A}#5`)).toEqual([
      "Request:done", "Question #9:done", "Spec:done", "Plan:done",
      "Slice #11:done", "PR:done", "Merged:done",
      "Slice #3:done", "PR #7:yourTurn", "Merged:next",
      "Slice #12:done", "PR #42:yourTurn", "Merged:next",
      "Slice #13:blocked", "PR:next",
      "Slice #14:waiting (waits for a free slot)", "PR:next",
      "Slice #15:waiting (waits for blockers #13, #14)", "PR:next",
      "Slice #16:waiting (waits for the ready label)", "PR:next",
    ]);
    expect(lane(state, `${A}#20`)).toEqual(["Issue #20:waiting (waits for a free slot)", "PR:next"]);
    expect(lane(state, `${A}#21`)).toEqual(["Issue #21:done", "PR #43:yourTurn", "Merged:next"]);
    expect(lane(state, `${A}#22`)).toEqual(["Issue #22:running", "PR:next"]);
    expect(lane(state, `${A}#23`)).toEqual(["Issue #23:blocked", "PR:next"]);
    expect(lane(state, `${A}#24`)).toEqual(["Issue #24:waiting (waits for a free slot)", "PR:next"]);
  });
});
