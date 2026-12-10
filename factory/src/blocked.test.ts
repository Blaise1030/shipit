import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import type { RunResult } from "./runner.ts";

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
  allowedTools: ["Read"],
  repos: [{ github: "acme/widget", path: "/src/widget" }],
};

/** Issue #7 of acme/widget, claimed by one poll, whose run then ends with `result`; then a second poll. */
async function endRun(result: RunResult, wrap: (gh: GitHub) => Partial<GitHub> = () => ({}), during?: (gh: GitHub) => Promise<void>) {
  const issue = { number: 7, title: "#7", body: "", createdAt: "2026-12-01T00:00:00Z", labels: [LABELS.ready], comments: [] as string[] };
  const memory: GitHub = {
    async issuesWithLabel(_repo, label) { return issue.labels.includes(label) ? [issue] : []; },
    async setLabels(_repo, _n, add, remove) { issue.labels = [...issue.labels.filter((l) => !remove.includes(l)), ...add]; },
    async comment(_repo, _n, body) { issue.comments.push(body); },
    // No linked PR, so cleanup (cleanup.test.ts) leaves the issue alone.
    async linkedPr() { return null; },
    async hasCommentWithMarker() { return false; },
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
  const deps: PollDeps = {
    github: gh,
    fetchDefaultTip: async () => "abc123",
    // The repo has run /shipkit init with LABELS, so repo health lets its issues through.
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async () => "created",
    startRun: () => ({ result: new Promise<RunResult>((resolve) => { end = resolve; }), logFile: LOG, stop() {} }),
    log: () => {},
    warn: (line) => { warnings.push(line); },
  };
  const factory = createFactory(config, deps);
  await poll(factory);
  await during?.(gh);
  end(result);
  await poll(factory).catch((err: Error) => warnings.push(err.message));
  return { issue, factory, warnings };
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
