import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const SPEC = "factory:spec";
const PLAN = "factory:plan";
const TRACKING = "factory:tracking";
const QUESTION = "factory:question";
const ANSWERED = "factory:answered";
const AWAITING = "factory:awaiting-approval";
const APPROVED = "factory:approved";
const CHANGES = "factory:changes-requested";
const MARKER = "<!-- shipit-factory:awaiting -->";
const PR = "https://github.com/acme/widget/pull/20";

// Spec § Approach and F5.3, F5.4, F6.1, copied literally.
const SHIPKIT_LINE =
  "You are in an isolated worktree for this feature. Write questions and drafts to GitHub as your Under an orchestrator section says, and end with exactly one report line.";
const SPEC_APPROVED = "The owner approved the spec.";
const PLAN_APPROVED = "The owner approved the plan.";
const REVISE = `Revise: address the comments on #7 and on ${PR} made after the latest comment marked ${MARKER}`;

/** Waits until `check` is true, polling every 50 ms; fails after `ms`. */
async function until(what: string, check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("approvals move a feature to plan and sub-issues; changes revise it", () => {
  let h: Harness;
  beforeEach(() => {
    h = createHarness();
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `pollIntervalSeconds: 0.2\nconcurrency: 3\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  });
  afterEach(() => h.cleanup());

  const prompts = () => h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!);
  const issue = (n: number) => h.issues().find((i) => i.number === n)!;
  const marked = () => (issue(7).comments ?? []).filter((c) => c.includes(MARKER));
  const start = (polls: number) => {
    const out = h.run(["start", "--max-polls", String(polls)]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);
  };
  /** The owner changes #7's labels (and may comment), as on GitHub. */
  const owner = (labels: (have: string[]) => string[], comment?: string) =>
    h.setIssues(h.issues().map((i) => (i.number === 7 ? { ...i, labels: labels(i.labels), comments: [...(i.comments ?? []), ...(comment ? [comment] : [])] } : i)));

  it("spec awaits approval → approved → plan (questions, answers) → awaits → changes requested → revise asks (answers) → revised → approved → tracking", async () => {
    h.setIssues([{ repo: "acme/widget", number: 7, title: "Dark mode everywhere", createdAt: "2026-12-01T00:00:00Z", labels: [SPEC] }]);

    // F5.1: the spec run ends AWAITING_APPROVAL: #7 awaits approval, with one marked comment linking the PR and the path.
    h.setClaude({ result: `Spec drafted.\nAWAITING_APPROVAL: spec docs/specs/x.md; PR ${PR}` }, 7);
    start(1);
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]!.split("\n")[0]).toBe("/shipkit spec #7");
    expect(issue(7).labels).toEqual([SPEC, AWAITING]);
    expect(marked()).toHaveLength(1);
    expect(marked()[0]).toContain(PR);
    expect(marked()[0]).toContain("docs/specs/x.md");

    // Waiting for the owner: no run.
    start(1);
    expect(prompts()).toHaveLength(1);

    // F5.2, F5.3: the owner approves; the poll moves #7 to plan without a spec run, and the plan run
    // carries the spec approval. It asks a question.
    owner((l) => [...l, APPROVED]);
    h.setClaude({ result: "QUESTIONS: #30", creates: [{ repo: "acme/widget", number: 30, title: "Question 30", body: "❓", labels: [QUESTION], parent: 7 }] }, 7);
    start(1);
    expect(prompts()).toHaveLength(2);
    const plan = prompts()[1]!;
    expect(plan.split("\n")[0]).toBe("/shipkit plan #7");
    expect(plan).toContain(SHIPKIT_LINE);
    expect(plan).toMatch(/^Labels: ready=factory:ready question=factory:question$/m);
    expect(plan.split("\n")).toContain(SPEC_APPROVED);
    expect(plan).not.toContain(PLAN_APPROVED);
    expect(issue(7).labels).toEqual([PLAN]);

    // F4.2 for plan: the owner answers #30; the next poll closes it and runs the plan again with Answers, which awaits approval.
    h.setIssues(h.issues().map((i) => (i.number === 30 ? { ...i, labels: [...i.labels, ANSWERED], comments: ["Yes."] } : i)));
    h.setClaude({ result: `AWAITING_APPROVAL: plan docs/plans/x.md; PR ${PR}` }, 7);
    start(2);
    expect(issue(30).state).toBe("CLOSED");
    expect(prompts()).toHaveLength(3);
    expect(prompts()[2]!.split("\n")[0]).toBe("/shipkit plan #7");
    expect(prompts()[2]).toMatch(/^Answers: #30$/m);
    expect(prompts()[2]!.split("\n")).toContain(SPEC_APPROVED);
    expect(issue(7).labels).toEqual([PLAN, AWAITING]);
    expect(marked()).toHaveLength(2);
    expect(marked()[1]).toContain("docs/plans/x.md");

    // F12.1's approval line: a running factory's status says #7 waits for the owner's approval of the plan.
    const statusFile = join(h.home, ".shipit", "status.json");
    const running = h.start(["start", "--max-polls", "10"], { timeoutMs: 30_000 });
    await until("a status written after a poll", () => existsSync(statusFile) && readFileSync(statusFile, "utf8").includes('"lastPollAt":"'));
    const status = h.run(["status"]);
    expect(status.code).toBe(0);
    expect(status.stdout).toMatch(/^\s+#7 Dark mode everywhere \(plan\): waits for your approval \(plan\)$/m);
    expect((await running).code).toBe(0);
    expect(prompts()).toHaveLength(3);

    // F6.3, F6.1: the owner asks for changes and approves at once: approved is removed, and the
    // plan is revised, not tracked. F6.5: the revise run asks two questions first, and keeps its gate.
    owner((l) => [...l, CHANGES, APPROVED], "Split slice 2 in two.");
    const asked = [31, 32].map((number) => ({ repo: "acme/widget", number, title: `Question ${number}`, body: "❓", labels: [QUESTION], parent: 7 }));
    h.setClaude({ result: "QUESTIONS: #31, #32", creates: asked }, 7);
    start(1);
    expect(prompts()).toHaveLength(4);
    const revise = prompts()[3]!;
    expect(revise.split("\n")[0]).toBe("/shipkit plan #7");
    expect(revise.split("\n")).toContain(REVISE);
    expect(revise.split("\n")).toContain(SPEC_APPROVED);
    expect(revise).not.toContain(PLAN_APPROVED);
    expect(issue(7).labels).toEqual([PLAN, AWAITING, CHANGES]);

    // Rules 1 and 2: while either question is open, #7 isn't runnable, even once #31 is answered.
    const answer = (n: number) => h.setIssues(h.issues().map((i) => (i.number === n ? { ...i, labels: [...i.labels, ANSWERED], comments: ["Two slices."] } : i)));
    start(2);
    expect(prompts()).toHaveLength(4);
    answer(31);
    start(2);
    expect(issue(31).state).toBe("CLOSED");
    expect(prompts()).toHaveLength(4);

    // F6.5, F4.2, F6.2: the owner answers #32; the next run still revises, now with the answers, and
    // reports: changes-requested is gone.
    answer(32);
    h.setClaude({ result: `AWAITING_APPROVAL: plan docs/plans/x.md; PR ${PR}` }, 7);
    start(2);
    expect(issue(32).state).toBe("CLOSED");
    expect(prompts()).toHaveLength(5);
    const revised = prompts()[4]!;
    expect(revised.split("\n")[0]).toBe("/shipkit plan #7");
    expect(revised.split("\n")).toContain(REVISE);
    expect(revised).toMatch(/^Answers: #30, #31, #32$/m);
    expect(issue(7).labels).toEqual([PLAN, AWAITING]);
    expect(marked()).toHaveLength(3);

    // F5.4, F5.5: the owner approves the plan; its run carries the plan approval and ends TRACKED.
    owner((l) => [...l, APPROVED]);
    h.setClaude({ result: "TRACKED: #21, #22" }, 7);
    start(1);
    expect(prompts()).toHaveLength(6);
    expect(prompts()[5]!.split("\n")[0]).toBe("/shipkit plan #7");
    expect(prompts()[5]!.split("\n")).toContain(PLAN_APPROVED);
    expect(prompts()[5]).not.toContain(SPEC_APPROVED);
    expect(prompts()[5]).not.toContain("Revise:");
    expect(issue(7).labels).toEqual([TRACKING]);

    // A tracking parent has no run.
    start(1);
    expect(prompts()).toHaveLength(6);
  }, 120_000);
});
