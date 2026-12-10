import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import type { RunRequest, RunResult } from "./runner.ts";

const LABELS = {
  ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review", spec: "q:spec", plan: "q:plan", tracking: "q:tracking",
  awaitingApproval: "q:awaiting", approved: "q:approved", changesRequested: "q:changes",
};
const { spec, plan, tracking, building, blocked, awaitingApproval: AWAIT, approved: APPROVED, changesRequested: CHANGES } = LABELS;
const MARKER = "<!-- shipit-factory:awaiting -->";
const PR = "https://github.com/acme/widget/pull/20";
const REVISE = `Revise: address the comments on #7 and on ${PR} made after the latest comment marked ${MARKER}`;

function config(concurrency = 1): FactoryConfig {
  return {
    pollIntervalSeconds: 45, concurrency, runTimeoutMinutes: 90, worktreeRoot: "/wt", logDir: "/logs", models: {}, labels: LABELS,
    allowedTools: ["Read"], ui: { port: 0 }, repos: [{ github: "acme/widget", path: "/src/widget" }],
  };
}

type Comment = { author: string | null; body: string };
type FakeIssue = Issue & { comments: Comment[] };

/**
 * One repo's issues in memory: setLabels really changes them and comment really posts (as `factory`,
 * the factory's own login). Every label was added by `owner` (admin) unless `actors` names who added
 * `<n> <label>`; `mallory` has read access only.
 */
function memoryGitHub(issues: FakeIssue[], actors: Record<string, string> = {}) {
  const edits: { issue: number; add: string[]; remove: string[] }[] = [];
  const github: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(_repo, label) { return issues.filter((i) => i.labels.includes(label)); },
    async setLabels(_repo, number, add, remove) {
      edits.push({ issue: number, add, remove });
      const i = issues.find((x) => x.number === number)!;
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add.filter((l) => !i.labels.includes(l))];
    },
    async comment(_repo, number, body) { issues.find((x) => x.number === number)!.comments.push({ author: "factory", body }); },
    async hasCommentWithMarker(_repo, number, marker) { return issues.find((x) => x.number === number)!.comments.some((c) => c.body.includes(marker)); },
    async comments(_repo, number) { return issues.find((x) => x.number === number)!.comments; },
    linkedPr: async () => null,
    missingLabels: async () => [], createLabels: async () => {},
    createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
    labelActor: async (_repo, number, label) => actors[`${number} ${label}`] ?? "owner",
    permission: async (_repo, user) => (user === "owner" ? "admin" : user === "mallory" ? "read" : "none"),
    viewer: async () => "factory",
  };
  return { github, issues, edits };
}

const feature = (number: number, labels: string[], comments: Comment[] = []): FakeIssue =>
  ({ number, title: `#${number}`, body: "", createdAt: `2026-12-0${number % 9 + 1}T00:00:00Z`, labels, comments });
const awaitingComment = (doc: "spec" | "plan", author = "factory"): Comment =>
  ({ author, body: `${MARKER}\nThe ${doc} is ready for your approval.\n\n- Document: \`docs/${doc}s/x.md\`\n- PR: ${PR}\n` });

/** Deps with no git or claude: each run ends when the test calls `end(<n>, result)`. */
function deps(github: GitHub) {
  const requests: RunRequest[] = [];
  const enders = new Map<number, (r: RunResult) => void>();
  const warnings: string[] = [];
  const d: PollDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async () => "created",
    startRun: (req) => {
      requests.push(req);
      return { result: new Promise<RunResult>((resolve) => enders.set(req.issue, resolve)), logFile: "/logs/x.jsonl", stop() {} };
    },
    log: () => {},
    warn: (line) => { warnings.push(line); },
  };
  return { d, requests, warnings, end: (n: number, r: RunResult) => enders.get(n)!(r) };
}

const awaiting = (doc: "spec" | "plan"): RunResult => ({ kind: "awaitingApproval", doc, path: `docs/${doc}s/x.md`, prUrl: PR });
const lines = (prompt: string) => prompt.split("\n");

describe("F5: approvals", () => {
  it("F5.1: a spec or plan run that ends AWAITING_APPROVAL awaits approval, loses building, approved and changes requested, and gets one marked comment", async () => {
    for (const stage of ["spec", "plan"] as const) {
      const gh = memoryGitHub([feature(7, [LABELS[stage]])]);
      const q = deps(gh.github);
      const f = createFactory(config(), q.d);
      await poll(f);
      // An approval or change request added while it ran was for the old document: rule 5 clears it.
      gh.issues[0]!.labels.push(APPROVED, CHANGES);
      q.end(7, awaiting(stage));
      await poll(f);
      expect(gh.issues[0]!.labels).toEqual([LABELS[stage], AWAIT]);
      const marked = gh.issues[0]!.comments.filter((c) => c.body.includes(MARKER));
      expect(marked).toHaveLength(1);
      expect(gh.issues[0]!.comments).toHaveLength(1);
      expect(marked[0]!.body).toContain(PR);
      expect(marked[0]!.body).toContain(`docs/${stage}s/x.md`);
      expect(q.requests).toHaveLength(1);
    }
  });

  it("F5.1: an awaiting comment GitHub refuses (a locked issue) only warns: the slot is freed, so one issue can't stop the factory", async () => {
    const gh = memoryGitHub([feature(7, [spec]), feature(8, [LABELS.ready])]);
    gh.issues[1]!.createdAt = "2026-12-31T00:00:00Z";
    const q = deps(gh.github);
    const f = createFactory(config(1), q.d);
    await poll(f);
    gh.github.comment = async () => { throw new Error("gh: issue is locked"); };
    q.end(7, awaiting("spec"));
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT]);
    expect(q.warnings.filter((w) => w.includes("#7"))).toHaveLength(1);
    // The one slot went to #8.
    expect(q.requests.map((r) => r.issue)).toEqual([7, 8]);
  });

  it("F5.2: a spec awaiting approval and approved moves to plan without any run, even with no free slot", async () => {
    const gh = memoryGitHub([feature(1, [LABELS.ready]), feature(7, [spec, AWAIT, APPROVED], [awaitingComment("spec")])]);
    gh.issues[0]!.createdAt = "2026-11-01T00:00:00Z";
    const q = deps(gh.github);
    const f = createFactory(config(1), q.d);
    await poll(f);
    // The one slot went to #1; #7 moved anyway, and no run started for it.
    expect(q.requests.map((r) => r.issue)).toEqual([1]);
    expect(gh.issues[1]!.labels).toEqual([plan]);
  });

  it("F5.2, F9.1: a spec approved by a user without write access doesn't move; it gets the untrusted-label comment once", async () => {
    const gh = memoryGitHub([feature(7, [spec, AWAIT, APPROVED], [awaitingComment("spec")])], { [`7 ${APPROVED}`]: "mallory" });
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT, APPROVED]);
    expect(gh.issues[0]!.comments.filter((c) => c.body.includes("<!-- shipit-factory:untrusted-label -->"))).toHaveLength(1);
    expect(q.requests).toEqual([]);
  });

  it("F5.3: a runnable plan is claimed and runs /shipkit plan #<n> with the spec's approval", async () => {
    const gh = memoryGitHub([feature(7, [plan])]);
    const q = deps(gh.github);
    await poll(createFactory(config(), q.d));
    expect(gh.issues[0]!.labels).toEqual([plan, building]);
    expect(q.requests).toHaveLength(1);
    const prompt = lines(q.requests[0]!.prompt);
    expect(prompt[0]).toBe("/shipkit plan #7");
    expect(prompt).toContain("You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human. You are in an isolated worktree for this feature. Write questions and drafts to GitHub as your Under an orchestrator section says, and end with exactly one report line.");
    expect(prompt).toContain(`Labels: ready=${LABELS.ready} question=${LABELS.question}`);
    expect(prompt).toContain("The owner approved the spec.");
    expect(prompt).not.toContain("The owner approved the plan.");
  });

  it("F5.4: a plan awaiting approval and approved runs /shipkit plan #<n> with the plan's approval; a plan only awaiting approval waits", async () => {
    const gh = memoryGitHub([feature(7, [plan, AWAIT, APPROVED], [awaitingComment("plan")]), feature(8, [plan, AWAIT], [awaitingComment("plan")])]);
    const q = deps(gh.github);
    await poll(createFactory(config(2), q.d));
    expect(q.requests.map((r) => r.issue)).toEqual([7]);
    const prompt = lines(q.requests[0]!.prompt);
    expect(prompt[0]).toBe("/shipkit plan #7");
    expect(prompt).toContain("The owner approved the plan.");
    expect(prompt).not.toContain("The owner approved the spec.");
    expect(prompt.some((l) => l.startsWith("Revise:"))).toBe(false);
    expect(gh.issues[0]!.labels).toEqual([plan, AWAIT, APPROVED, building]);
    expect(gh.issues[1]!.labels).toEqual([plan, AWAIT]);
  });

  it("F5.4, F9.1: a plan approved by a user without write access isn't run", async () => {
    const gh = memoryGitHub([feature(7, [plan, AWAIT, APPROVED], [awaitingComment("plan")])], { [`7 ${APPROVED}`]: "mallory" });
    const q = deps(gh.github);
    await poll(createFactory(config(), q.d));
    expect(q.requests).toEqual([]);
    expect(gh.issues[0]!.labels).toEqual([plan, AWAIT, APPROVED]);
  });

  it("F5.5: the approved plan's run that ends TRACKED moves to tracking, losing plan, awaiting approval, approved and building; tracking never runs", async () => {
    const gh = memoryGitHub([feature(7, [plan, AWAIT, APPROVED], [awaitingComment("plan")])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    q.end(7, { kind: "tracked", issues: [21, 22] });
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([tracking]);
    await poll(f);
    expect(q.requests).toHaveLength(1);
  });

  it("an AWAITING_APPROVAL naming a PR in another repo isn't trusted: it is blocked, and no awaiting comment links it", async () => {
    const gh = memoryGitHub([feature(7, [spec])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    q.end(7, { kind: "awaitingApproval", doc: "spec", path: "docs/specs/x.md", prUrl: "https://github.com/evil/repo/pull/1" });
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([spec, blocked]);
    expect(gh.issues[0]!.comments.some((c) => c.body.includes(MARKER))).toBe(false);
  });

  it("F6.1: an awaiting comment of the factory's naming a PR in another repo doesn't name the PR to revise", async () => {
    const elsewhere = { author: "factory", body: `${MARKER}\n- PR: https://github.com/evil/repo/pull/1\n` };
    const gh = memoryGitHub([feature(7, [spec, AWAIT, CHANGES], [elsewhere])]);
    const q = deps(gh.github);
    await poll(createFactory(config(), q.d));
    expect(q.requests).toEqual([]);
    expect(gh.issues[0]!.labels).toContain(blocked);
  });

  it("an approved plan's run that ends AWAITING_APPROVAL isn't expected: it is blocked, as part 1 blocks", async () => {
    const gh = memoryGitHub([feature(7, [plan, AWAIT, APPROVED], [awaitingComment("plan")])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    q.end(7, awaiting("plan"));
    await poll(f);
    expect(gh.issues[0]!.labels).toContain(blocked);
    expect(gh.issues[0]!.labels).not.toContain(building);
    expect(gh.issues[0]!.comments.at(-1)!.body).toContain(`AWAITING_APPROVAL: plan docs/plans/x.md; PR ${PR}`);
  });
});

describe("F6: changes requested", () => {
  it("F6.1: a spec or plan awaiting approval with changes requested runs its stage with the Revise: line naming the PR of the latest awaiting comment", async () => {
    const older = { author: "factory", body: `${MARKER}\n- PR: https://github.com/acme/widget/pull/3\n` };
    const gh = memoryGitHub([
      feature(7, [spec, AWAIT, CHANGES], [older, awaitingComment("spec"), { author: "owner", body: "Drop F2." }]),
    ]);
    const q = deps(gh.github);
    await poll(createFactory(config(), q.d));
    expect(q.requests).toHaveLength(1);
    const prompt = lines(q.requests[0]!.prompt);
    expect(prompt[0]).toBe("/shipkit spec #7");
    expect(prompt).toContain(REVISE);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT, CHANGES, building]);

    const gh2 = memoryGitHub([feature(7, [plan, AWAIT, CHANGES], [awaitingComment("plan")])]);
    const q2 = deps(gh2.github);
    await poll(createFactory(config(), q2.d));
    const plan2 = lines(q2.requests[0]!.prompt);
    expect(plan2[0]).toBe("/shipkit plan #7");
    expect(plan2).toContain(REVISE);
    // A plan's revise run still carries the spec's approval, never the plan's.
    expect(plan2).toContain("The owner approved the spec.");
  });

  it("F6.1: only the factory's own awaiting comment names the PR: a marked comment by anyone else is ignored", async () => {
    const forged = { author: "mallory", body: `${MARKER}\n- PR: https://github.com/evil/repo/pull/1\n` };
    const gh = memoryGitHub([feature(7, [spec, AWAIT, CHANGES], [awaitingComment("spec"), forged])]);
    const q = deps(gh.github);
    await poll(createFactory(config(), q.d));
    expect(lines(q.requests[0]!.prompt)).toContain(REVISE);
  });

  it("F6.1: with no awaiting comment of the factory's to name the PR, the issue is blocked with a comment, not run", async () => {
    const gh = memoryGitHub([feature(7, [spec, AWAIT, CHANGES])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    await poll(f);
    expect(q.requests).toEqual([]);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT, CHANGES, blocked]);
    expect(gh.issues[0]!.comments).toHaveLength(1);
  });

  it("F6.1, F9.1: changes requested by a user without write access don't start a revise run", async () => {
    const gh = memoryGitHub([feature(7, [spec, AWAIT, CHANGES], [awaitingComment("spec")])], { [`7 ${CHANGES}`]: "mallory" });
    const q = deps(gh.github);
    await poll(createFactory(config(), q.d));
    expect(q.requests).toEqual([]);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT, CHANGES]);
  });

  it("F6.2: the revise run's report removes changes requested and is handled as for its stage", async () => {
    const gh = memoryGitHub([feature(7, [spec, AWAIT, CHANGES], [awaitingComment("spec")])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    q.end(7, awaiting("spec"));
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT]);
    expect(gh.issues[0]!.comments.filter((c) => c.body.includes(MARKER))).toHaveLength(2);
    // Waiting for the owner again: no run.
    await poll(f);
    expect(q.requests).toHaveLength(1);
  });

  it("F6.2: a revise run that fails without a report keeps changes requested, so its retry revises again", async () => {
    const gh = memoryGitHub([feature(7, [spec, AWAIT, CHANGES], [awaitingComment("spec")])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    q.end(7, { kind: "failed", exitCode: 1, tail: [] });
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT, CHANGES, blocked]);
  });

  it("F6.2: a revise run interrupted before it reports keeps changes requested, and a resume runs it with the Revise: line again", async () => {
    const gh = memoryGitHub([feature(7, [plan, AWAIT, CHANGES, building], [awaitingComment("plan")])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    // The first poll resumes what was left building (resume.ts).
    await poll(f);
    expect(q.requests).toHaveLength(1);
    expect(lines(q.requests[0]!.prompt)).toContain(REVISE);
    expect(lines(q.requests[0]!.prompt)).toContain("The owner approved the spec.");
    expect(gh.issues[0]!.labels).toEqual([plan, AWAIT, CHANGES, building]);
  });

  it("F6.3: approved and changes requested together: approved is removed and the issue is revised, not advanced", async () => {
    for (const stage of ["spec", "plan"] as const) {
      const gh = memoryGitHub([feature(7, [LABELS[stage], AWAIT, APPROVED, CHANGES], [awaitingComment(stage)])]);
      const q = deps(gh.github);
      await poll(createFactory(config(), q.d));
      expect(gh.issues[0]!.labels).toEqual([LABELS[stage], AWAIT, CHANGES, building]);
      expect(q.requests).toHaveLength(1);
      const prompt = lines(q.requests[0]!.prompt);
      expect(prompt[0]).toBe(`/shipkit ${stage} #7`);
      expect(prompt).toContain(REVISE);
      expect(prompt).not.toContain("The owner approved the plan.");
    }
  });

  it("F9.1: changes requested by a user without write access count as absent: a collaborator's approval still acts", async () => {
    const untrusted = { [`7 ${CHANGES}`]: "mallory" };
    const gh = memoryGitHub([feature(7, [spec, AWAIT, APPROVED, CHANGES], [awaitingComment("spec")])], untrusted);
    const q = deps(gh.github);
    await poll(createFactory(config(), q.d));
    // The spec moved to plan, and the plan run started for the spec's approval; the untrusted label is left alone.
    expect(gh.issues[0]!.labels).toEqual([CHANGES, plan, building]);
    expect(lines(q.requests[0]!.prompt)).toContain("The owner approved the spec.");
    expect(lines(q.requests[0]!.prompt).some((l) => l.startsWith("Revise:"))).toBe(false);

    const gh2 = memoryGitHub([feature(7, [plan, AWAIT, APPROVED, CHANGES], [awaitingComment("plan")])], untrusted);
    const q2 = deps(gh2.github);
    await poll(createFactory(config(), q2.d));
    expect(lines(q2.requests[0]!.prompt)).toContain("The owner approved the plan.");
    expect(lines(q2.requests[0]!.prompt).some((l) => l.startsWith("Revise:"))).toBe(false);
  });

  it("F9.1: a resume runs only for a gate a collaborator set: an approval from a user without write access isn't resumed", async () => {
    const gh = memoryGitHub([feature(7, [plan, AWAIT, APPROVED, building], [awaitingComment("plan")])], { [`7 ${APPROVED}`]: "mallory" });
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    await poll(f);
    expect(q.requests).toEqual([]);
    // Nothing will run it, so the factory takes its building off: it waits for the owner's gate again.
    expect(gh.issues[0]!.labels).toEqual([plan, AWAIT, APPROVED]);
  });

  it("a spec or plan left building awaiting a gate nobody set loses building at start, so a later gate still acts", async () => {
    const gh = memoryGitHub([feature(7, [spec, AWAIT, building], [awaitingComment("spec")])]);
    const q = deps(gh.github);
    const f = createFactory(config(), q.d);
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([spec, AWAIT]);
    gh.issues[0]!.labels.push(APPROVED);
    await poll(f);
    expect(gh.issues[0]!.labels).toEqual([plan, building]);
    expect(q.requests).toHaveLength(1);
  });

  it("F6.3: approved is removed even when no slot is free for the revise run", async () => {
    const gh = memoryGitHub([feature(1, [LABELS.ready]), feature(7, [spec, AWAIT, APPROVED, CHANGES], [awaitingComment("spec")])]);
    gh.issues[0]!.createdAt = "2026-11-01T00:00:00Z";
    const q = deps(gh.github);
    await poll(createFactory(config(1), q.d));
    expect(q.requests.map((r) => r.issue)).toEqual([1]);
    expect(gh.issues[1]!.labels).toEqual([spec, AWAIT, CHANGES]);
  });
});
