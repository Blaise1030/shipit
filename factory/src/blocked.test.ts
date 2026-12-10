import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import type { RunResult } from "./runner.ts";
import { AWAITING_MARKER } from "./stages.ts";
import { UNTRUSTED_MARKER } from "./trust.ts";

const LABELS = { ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review" };
const LOG = "/logs/acme-widget/issue-7-20261210T010203Z.jsonl";

const config: FactoryConfig = {
  pollIntervalSeconds: 60,
  concurrency: 1,
  runTimeoutMinutes: 90,
  worktreeRoot: "/wt",
  logDir: "/logs",
  models: {},
  labels: LABELS,
  allowedTools: ["Read"], ui: { port: 0 },
  repos: [{ github: "acme/widget", path: "/src/widget" }],
};

/**
 * Issue #7 of acme/widget, with `labels` (ready by default), claimed by one poll, whose run then ends
 * with `result`; then a second poll. `prompts`: each run's prompt, in order.
 */
async function endRun(result: RunResult, wrap: (gh: GitHub) => Partial<GitHub> = () => ({}), during?: (gh: GitHub) => Promise<void>, labels: string[] = [LABELS.ready]) {
  const issue = { number: 7, title: "#7", body: "", createdAt: "2026-12-01T00:00:00Z", labels: [...labels], comments: [] as string[] };
  const memory: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(_repo, label) { return issue.labels.includes(label) ? [issue] : []; },
    async setLabels(_repo, _n, add, remove) { issue.labels = [...issue.labels.filter((l) => !remove.includes(l)), ...add]; },
    async comment(_repo, _n, body) { issue.comments.push(body); },
    // No linked PR, so cleanup (cleanup.test.ts) leaves the issue alone.
    async linkedPr() { return null; },
    async hasCommentWithMarker(_repo, _n, marker) { return issue.comments.some((c) => c.includes(marker)); },
    missingLabels: async () => [],
    createLabels: async () => {}, createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
    // Every label was added by an admin, so the trust check (trust.ts) lets each one through.
    labelActor: async () => "owner",
    viewer: async () => "owner", comments: async () => [],
    permission: async () => "admin",
  };
  const gh: GitHub = { ...memory, ...wrap(memory) };
  let end: (r: RunResult) => void = () => {};
  const warnings: string[] = [];
  const prompts: string[] = [];
  const deps: PollDeps = {
    github: gh,
    fetchDefaultTip: async () => "abc123",
    // The repo has run /shipkit init with LABELS, so repo health lets its issues through.
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async () => "created",
    startRun: (req) => {
      prompts.push(req.prompt);
      return { result: new Promise<RunResult>((resolve) => { end = resolve; }), logFile: LOG, stop() {} };
    },
    log: () => {},
    warn: (line) => { warnings.push(line); },
  };
  const factory = createFactory(config, deps);
  await poll(factory);
  await during?.(gh);
  end(result);
  await poll(factory).catch((err: Error) => warnings.push(err.message));
  return { issue, factory, warnings, prompts };
}

describe("a run that can't finish", () => {
  it("F2.1: ends BLOCKED → only building is removed; buildkit writes the label and comment", async () => {
    // Buildkit blocks the issue and says why before it reports.
    const { issue, factory } = await endRun({ kind: "blocked", line: "BLOCKED: x" }, undefined, async (gh) => {
      await gh.setLabels("acme/widget", 7, [LABELS.blocked], []);
      await gh.comment("acme/widget", 7, "buildkit: blocked on x");
    });
    expect(issue.labels).toEqual([LABELS.blocked]);
    expect(issue.comments).toEqual(["buildkit: blocked on x"]);
    expect(factory.active).toEqual([]);
  });

  it("F2.2: fails → blocked instead of building, one comment with the exit code, the result's last lines and the log", async () => {
    const tail = ["Tried.", "```", ...Array.from({ length: 17 }, (_, i) => `step ${i + 1}`), "Still trying."];
    const { issue, factory } = await endRun({ kind: "failed", exitCode: 137, tail });
    expect(issue.labels).toEqual([LABELS.blocked]);
    expect(issue.comments).toHaveLength(1);
    const [body] = issue.comments;
    expect(body).toMatch(/exit 137\b/);
    expect(body).toContain(tail.join("\n"));
    expect(body).toContain(LOG);
    // A fence in the tail can't close the block it is quoted in.
    expect(body).toMatch(/^(`{4,})\n[^]*\n\1$/m);
    expect(factory.active).toEqual([]);
  });

  it("F2.2: says so when the run printed no final result, or was killed (no exit code)", async () => {
    const { issue } = await endRun({ kind: "failed", exitCode: null, tail: [] });
    expect(issue.labels).toEqual([LABELS.blocked]);
    expect(issue.comments).toHaveLength(1);
    expect(issue.comments[0]).toContain("no exit code");
    expect(issue.comments[0]).toContain("no final result");
    expect(issue.comments[0]).toContain(LOG);
  });

  it("F2.3: times out → blocked as for a failure, with the reason timed out after <m> minutes", async () => {
    const { issue } = await endRun({ kind: "timedOut", minutes: 0.02 });
    expect(issue.labels).toEqual([LABELS.blocked]);
    expect(issue.comments).toHaveLength(1);
    expect(issue.comments[0]).toContain("timed out after 0.02 minutes");
    expect(issue.comments[0]).toContain(LOG);
  });

  it("keeps a failed run until its relabel succeeds, and comments once", async () => {
    let fail = true;
    const labels: string[][] = [];
    const { issue, factory } = await endRun({ kind: "failed", exitCode: 1, tail: ["x"] }, (memory) => ({
      async setLabels(repo, n, add, remove) {
        if (add.includes(LABELS.blocked) && fail) { fail = false; throw new Error("gh: network down"); }
        labels.push([...add, ...remove.map((l) => `-${l}`)]);
        await memory.setLabels(repo, n, add, remove);
      },
    }));
    expect(issue.comments).toEqual([]);
    expect(factory.active).toHaveLength(1);
    await poll(factory);
    expect(labels.at(-1)).toEqual([LABELS.blocked, `-${LABELS.building}`]);
    expect(issue.labels).toEqual([LABELS.blocked]);
    expect(issue.comments).toHaveLength(1);
    expect(factory.active).toEqual([]);
  });

  it("keeps the comment under GitHub's 65,536-character limit, keeping the end of the result and the log", async () => {
    const tail = ["a".repeat(100_000), "the last line"];
    const { issue } = await endRun({ kind: "failed", exitCode: 1, tail });
    expect(issue.comments).toHaveLength(1);
    const [body] = issue.comments;
    expect(body!.length).toBeLessThanOrEqual(65_536);
    expect(body).toContain("the last line");
    expect(body).toContain(LOG);
  });

  it("frees the slot and warns when the comment can't be posted (a locked issue), so later polls still claim", async () => {
    const { issue, factory, warnings } = await endRun({ kind: "failed", exitCode: 1, tail: ["x"] }, () => ({
      async comment() { throw new Error("gh: issue is locked"); },
    }));
    expect(issue.labels).toEqual([LABELS.blocked]);
    expect(factory.active).toEqual([]);
    expect(warnings.join("\n")).toMatch(/acme\/widget#7.*issue is locked/);
    expect(warnings.join("\n")).toContain(LOG);
  });
});

describe("a failed stage (intake F7)", () => {
  const { request, spec, plan, awaitingApproval, approved, blocked } = LABELS;
  const RETRY = `remove the \`${blocked}\` label`;
  const DONE: RunResult = { kind: "done", prUrl: "https://github.com/acme/widget/pull/30" };

  it("F7.1: a request, spec or plan run with an ending its row doesn't list, or that fails, keeps its stage, has blocked, loses building and awaiting approval (not an approved plan's, F7.5), and gets one comment quoting the ending and how to retry", async () => {
    const cases: { labels: string[]; result: RunResult; quoted: string; after: string[] }[] = [
      { labels: [request], result: { kind: "blocked", line: "BLOCKED: missing rule Tracker" }, quoted: "BLOCKED: missing rule Tracker", after: [request, blocked] },
      // A near miss of the expected "BLOCKED: too big" is a plain BLOCKED.
      { labels: [request], result: { kind: "blocked", line: "BLOCKED: too bigger" }, quoted: "BLOCKED: too bigger", after: [request, blocked] },
      { labels: [request], result: { kind: "questions", issues: [8] }, quoted: "QUESTIONS: #8", after: [request, blocked] },
      { labels: [request], result: { kind: "failed", exitCode: 2, tail: ["gave up here"] }, quoted: "gave up here", after: [request, blocked] },
      { labels: [spec], result: { kind: "blocked", line: "BLOCKED: no network" }, quoted: "BLOCKED: no network", after: [spec, blocked] },
      { labels: [spec], result: DONE, quoted: "DONE: PR https://github.com/acme/widget/pull/30", after: [spec, blocked] },
      { labels: [spec], result: { kind: "tracked", issues: [21, 22] }, quoted: "TRACKED: #21, #22", after: [spec, blocked] },
      { labels: [spec], result: { kind: "timedOut", minutes: 5 }, quoted: "timed out after 5 minutes", after: [spec, blocked] },
      // An approved plan's run expects only TRACKED.
      { labels: [plan, awaitingApproval, approved], result: DONE, quoted: "DONE: PR https://github.com/acme/widget/pull/30", after: [plan, awaitingApproval, approved, blocked] },
      {
        labels: [plan, awaitingApproval, approved], result: { kind: "awaitingApproval", doc: "plan", path: "docs/plans/x.md", prUrl: "https://github.com/acme/widget/pull/20" },
        quoted: "AWAITING_APPROVAL: plan docs/plans/x.md; PR https://github.com/acme/widget/pull/20", after: [plan, awaitingApproval, approved, blocked],
      },
      { labels: [plan, awaitingApproval, approved], result: { kind: "failed", exitCode: 1, tail: ["sub-issue create failed"] }, quoted: "sub-issue create failed", after: [plan, awaitingApproval, approved, blocked] },
    ];
    for (const c of cases) {
      const what = `${c.labels.join("+")} ending ${c.quoted}`;
      const { issue, factory } = await endRun(c.result, undefined, undefined, c.labels);
      expect(issue.labels, what).toEqual(c.after);
      expect(issue.comments, what).toHaveLength(1);
      expect(issue.comments[0], what).toContain(c.quoted);
      expect(issue.comments[0], what).toContain(RETRY);
      expect(factory.active, what).toEqual([]);
    }
  });

  it("F7.5 (owner decision): a failed approved plan's run keeps awaiting approval and approved, says the retry tracks the approved plan, and its retry does", async () => {
    const results: RunResult[] = [DONE, { kind: "blocked", line: "BLOCKED: gh failed" }, { kind: "failed", exitCode: 1, tail: ["x"] }, { kind: "timedOut", minutes: 5 }, { kind: "questions", issues: [30] }];
    for (const result of results) {
      let who: string | null = null;
      const { issue, factory, prompts } = await endRun(result, removedBy(() => who), undefined, [plan, awaitingApproval, approved]);
      expect(issue.labels, result.kind).toEqual([plan, awaitingApproval, approved, blocked]);
      expect(issue.comments, result.kind).toHaveLength(1);
      expect(issue.comments[0], result.kind).toContain(RETRY);
      expect(issue.comments[0], result.kind).toMatch(/runs the approved plan again/);
      expect(issue.comments[0], result.kind).not.toMatch(/draft/);
      issue.labels = issue.labels.filter((l) => l !== blocked);
      who = "owner";
      await poll(factory);
      expect(prompts, result.kind).toHaveLength(2);
      expect(prompts[1]!.split("\n")[0], result.kind).toBe("/shipkit plan #7");
      expect(prompts[1]!.split("\n"), result.kind).toContain("The owner approved the plan.");
    }
    // Any other stage's comment doesn't promise it.
    const { issue } = await endRun(DONE, undefined, undefined, [spec]);
    expect(issue.comments[0]).not.toMatch(/approved plan/);
  });

  it("F7.2: an issue with a stage label and blocked isn't runnable, whatever its gate", async () => {
    const { changesRequested } = LABELS;
    for (const labels of [[request, blocked], [spec, blocked], [plan, blocked], [spec, awaitingApproval, changesRequested, blocked], [plan, awaitingApproval, approved, blocked]]) {
      const { issue, prompts } = await endRun(DONE, undefined, undefined, labels);
      expect(prompts, labels.join("+")).toEqual([]);
      expect(issue.labels, labels.join("+")).toEqual(labels);
    }
  });

  /** A trust check where `remover()` last removed blocked (null: nobody yet), and only mallory lacks write access. */
  const removedBy = (remover: () => string | null) => (): Partial<GitHub> => ({
    labelActor: async (_repo, _n, _label, change) => (change === "removed" ? remover() : "owner"),
    permission: async (_repo, user) => (user === "mallory" ? "read" : "admin"),
  });

  it("F7.3: once a collaborator removes blocked, the next poll runs the same stage again; mallory (read) removing it is ignored", async () => {
    for (const [remover, runs] of [["owner", 2], ["mallory", 1]] as const) {
      let who: string | null = null;
      const { issue, factory, prompts } = await endRun({ kind: "blocked", line: "BLOCKED: no network" }, removedBy(() => who), undefined, [spec]);
      expect(issue.labels, remover).toEqual([spec, blocked]);
      issue.labels = issue.labels.filter((l) => l !== blocked);
      who = remover;
      await poll(factory);
      expect(prompts, remover).toHaveLength(runs);
      expect(prompts[0]!.split("\n")[0], remover).toBe("/shipkit spec #7");
      expect(prompts.at(-1), remover).toBe(prompts[0]);
      // Another poll changes nothing: mallory's removal stays ignored, and says so once.
      await poll(factory);
      expect(prompts, remover).toHaveLength(runs);
      expect(issue.comments.filter((c) => c.includes(UNTRUSTED_MARKER)), remover).toHaveLength(remover === "mallory" ? 1 : 0);
    }
  });

  it("F7.6 (owner decision, with F6.2): a failed revise run keeps awaiting approval and changes requested, so its retry revises the same draft", async () => {
    const { changesRequested } = LABELS;
    const PR = "https://github.com/acme/widget/pull/20";
    for (const stage of [spec, plan]) for (const result of [DONE, { kind: "tracked", issues: [21] }, { kind: "blocked", line: "BLOCKED: no network" }, { kind: "failed", exitCode: 1, tail: ["x"] }, { kind: "timedOut", minutes: 5 }] as RunResult[]) {
      const what = `${stage} ${result.kind}`;
      let who: string | null = null;
      const { issue, factory, prompts } = await endRun(result, () => ({
        ...removedBy(() => who)(),
        // The factory's own awaiting comment names the PR a Revise: line revises.
        comments: async () => [{ author: "owner", body: `${AWAITING_MARKER}\n- PR: ${PR}` }],
      }), undefined, [stage, awaitingApproval, changesRequested]);
      expect(issue.labels, what).toEqual([stage, awaitingApproval, changesRequested, blocked]);
      expect(issue.comments, what).toHaveLength(1);
      expect(issue.comments[0], what).toContain(RETRY);
      expect(issue.comments[0], what).not.toMatch(/approved plan/);
      issue.labels = issue.labels.filter((l) => l !== blocked);
      who = "owner";
      await poll(factory);
      expect(prompts, what).toHaveLength(2);
      expect(prompts[1]!.split("\n")[0], what).toBe(`/shipkit ${stage === spec ? "spec" : "plan"} #7`);
      expect(prompts[1]!.split("\n"), what).toContain(`Revise: address the comments on #7 and on ${PR} made after the latest comment marked ${AWAITING_MARKER}`);
    }
  });
});
