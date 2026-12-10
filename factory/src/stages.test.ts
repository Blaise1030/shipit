import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import { ORCHESTRATOR_LINE, ORCHESTRATOR_SENTENCE, SHIPKIT_LINE, type RunResult } from "./runner.ts";
import { conflicting, gateOf, hasRun, onReport, promptFor, stageOf } from "./stages.ts";

const LABELS = {
  ...DEFAULT_LABELS, request: "q:request", spec: "q:spec", plan: "q:plan", tracking: "q:tracking", building: "q:building", inReview: "q:review", blocked: "q:blocked",
  ready: "q:ready", question: "q:question", awaitingApproval: "q:awaiting", approved: "q:approved", changesRequested: "q:changes",
};
const LABEL_LINE = "Labels: ready=q:ready question=q:question";
const cfg = { labels: LABELS } as FactoryConfig;

describe("stageOf", () => {
  it("is the issue's stage label's role, or null for a ready issue or none", () => {
    expect(stageOf(["bug", LABELS.request, LABELS.building], cfg)).toBe("request");
    expect(stageOf([LABELS.spec], cfg)).toBe("spec");
    expect(stageOf([LABELS.ready], cfg)).toBeNull();
    expect(stageOf(["factory:request"], cfg)).toBeNull();
  });
});

describe("conflicting (rule 4)", () => {
  it("names each of ready, request, spec, plan, tracking the issue has when it has more than one", () => {
    expect(conflicting([LABELS.ready, "bug", LABELS.request], cfg)).toEqual([LABELS.ready, LABELS.request]);
    expect(conflicting([LABELS.request, LABELS.plan, LABELS.tracking], cfg)).toEqual([LABELS.request, LABELS.plan, LABELS.tracking]);
    expect(conflicting([LABELS.request, LABELS.building, LABELS.blocked], cfg)).toEqual([]);
    expect(conflicting([LABELS.ready], cfg)).toEqual([]);
  });
});

describe("promptFor", () => {
  it("F2.1: runs /buildkit #<n> for a request as for a ready issue, models inside the prompt, then the orchestrator and label lines", () => {
    expect(promptFor("request", 7, { models: {} }, cfg)).toBe(`/buildkit #7\n\n${ORCHESTRATOR_LINE}\n${LABEL_LINE}`);
    expect(promptFor("request", 7, { models: { build: "haiku", review: "opus" } }, cfg))
      .toBe(`/buildkit #7 --build-model haiku --review-model opus\n\n${ORCHESTRATOR_LINE}\n${LABEL_LINE}`);
    expect(promptFor(null, 8, { models: { build: "sonnet" } }, cfg)).toBe(`/buildkit #8 --build-model sonnet\n\n${ORCHESTRATOR_LINE}\n${LABEL_LINE}`);
  });

  it("F3.3: runs /shipkit spec #<n> with the shared orchestrator sentence, the shipkit line and the label line", () => {
    expect(promptFor("spec", 7, { models: {} }, cfg)).toBe(`/shipkit spec #7\n\n${ORCHESTRATOR_SENTENCE} ${SHIPKIT_LINE}\n${LABEL_LINE}`);
    // The spec's words, copied literally, so a change to the constants can't pass unnoticed.
    expect(promptFor("spec", 7, { models: {} }, cfg)).toBe(
      "/shipkit spec #7\n\nYou were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human. " +
      "You are in an isolated worktree for this feature. Write questions and drafts to GitHub as your Under an orchestrator section says, " +
      "and end with exactly one report line.\nLabels: ready=q:ready question=q:question",
    );
    expect(promptFor("spec", 7, { models: { build: "haiku" } }, cfg)).toBe(`/shipkit spec #7 --build-model haiku\n\n${ORCHESTRATOR_SENTENCE} ${SHIPKIT_LINE}\n${LABEL_LINE}`);
  });

  it("F5.3: runs /shipkit plan #<n> with the orchestrator, shipkit and label lines, and the spec's approval", () => {
    expect(promptFor("plan", 7, { models: {}, approved: "spec" }, cfg))
      .toBe(`/shipkit plan #7\n\n${ORCHESTRATOR_SENTENCE} ${SHIPKIT_LINE}\n${LABEL_LINE}\nThe owner approved the spec.`);
  });

  it("F5.4: runs /shipkit plan #<n> with those lines and the plan's approval", () => {
    expect(promptFor("plan", 7, { models: {}, approved: "plan" }, cfg))
      .toBe(`/shipkit plan #7\n\n${ORCHESTRATOR_SENTENCE} ${SHIPKIT_LINE}\n${LABEL_LINE}\nThe owner approved the plan.`);
  });

  it("F6.1: a revise run has the Revise: line naming the issue, the PR and the awaiting marker", () => {
    const pr = "https://github.com/acme/widget/pull/20";
    const line = `Revise: address the comments on #7 and on ${pr} made after the latest comment marked <!-- shipit-factory:awaiting -->`;
    expect(promptFor("spec", 7, { models: {}, revise: pr }, cfg).split("\n").at(-1)).toBe(line);
    expect(promptFor("plan", 7, { models: {}, approved: "spec", answers: [30], revise: pr }, cfg).split("\n").slice(3))
      .toEqual([LABEL_LINE, "The owner approved the spec.", "Answers: #30", line]);
    expect(promptFor("spec", 7, { models: {} }, cfg)).not.toContain("Revise:");
  });

  it("F4.2: adds Answers: #a, #b naming the answered questions, for a request and a spec", () => {
    expect(promptFor("spec", 7, { models: {}, answers: [8, 9] }, cfg).split("\n").at(-1)).toBe("Answers: #8, #9");
    expect(promptFor("request", 10, { models: {}, answers: [11] }, cfg).split("\n").at(-1)).toBe("Answers: #11");
    expect(promptFor("request", 10, { models: {}, answers: [] }, cfg)).not.toContain("Answers:");
  });
});

describe("gateOf (rules 2 and 5)", () => {
  const { spec, plan, request, awaitingApproval: wait, approved, changesRequested: changes } = LABELS;
  it("a spec or plan not awaiting approval runs for no gate; one awaiting approval waits for the owner", () => {
    expect(gateOf("spec", [spec], cfg)).toBeNull();
    expect(gateOf("plan", [plan], cfg)).toBeNull();
    expect(gateOf("spec", [spec, wait], cfg)).toBe("waiting");
    expect(gateOf("plan", [plan, wait], cfg)).toBe("waiting");
  });

  it("F5.4: a plan awaiting approval and approved runs for the approval; a spec's approval moves it, with no run (F5.2)", () => {
    expect(gateOf("plan", [plan, wait, approved], cfg)).toBe("approved");
    expect(gateOf("spec", [spec, wait, approved], cfg)).toBe("waiting");
  });

  it("F6.1, F6.3: changes requested on a spec or plan awaiting approval revises it, even when approved too", () => {
    expect(gateOf("spec", [spec, wait, changes], cfg)).toBe("revise");
    expect(gateOf("plan", [plan, wait, changes], cfg)).toBe("revise");
    expect(gateOf("spec", [spec, wait, approved, changes], cfg)).toBe("revise");
    expect(gateOf("plan", [plan, wait, approved, changes], cfg)).toBe("revise");
  });

  it("gates count only while the document awaits approval, and only for spec and plan", () => {
    expect(gateOf("plan", [plan, approved], cfg)).toBeNull();
    expect(gateOf("spec", [spec, changes], cfg)).toBeNull();
    expect(gateOf("request", [request, wait, changes], cfg)).toBeNull();
    expect(gateOf(null, [wait, approved], cfg)).toBeNull();
  });
});

describe("hasRun", () => {
  it("F5.3: plan has a run; tracking never does (F8.4)", () => {
    expect(([null, "request", "spec", "plan", "tracking"] as const).map((s) => hasRun(s))).toEqual([true, true, true, true, false]);
  });
});

describe("onReport", () => {
  const done = { kind: "done", prUrl: "https://github.com/acme/widget/pull/8" } as const;

  it("F2.2: a request that ends DONE: PR gets in review and loses request and building", () => {
    expect(onReport("request", done, cfg)).toEqual({ add: [LABELS.inReview], remove: [LABELS.building, LABELS.request] });
  });

  it("a ready issue that ends DONE gets in review and loses building", () => {
    expect(onReport(null, done, cfg)).toEqual({ add: [LABELS.inReview], remove: [LABELS.building] });
  });

  it("F3.1: a request that ends BLOCKED: too big moves to spec, losing request, building and blocked", () => {
    expect(onReport("request", { kind: "blocked", line: "BLOCKED: too big, 3 outcomes (a, b, c); run /shipkit #7" }, cfg))
      .toEqual({ add: [LABELS.spec], remove: [LABELS.building, LABELS.request, LABELS.blocked] });
  });

  it("F3.2: a request that ends BLOCKED: criteria unclear keeps request, loses building, and asks the proposal as a question", () => {
    expect(onReport("request", { kind: "blocked", line: "BLOCKED: criteria unclear; proposed: Given a, when b, then c" }, cfg))
      .toEqual({ add: [], remove: [LABELS.building], createQuestion: "Given a, when b, then c" });
  });

  it("F3.4: a spec run that ends QUESTIONS keeps spec and loses building (and, rule 6, awaiting approval and F6.2's changes requested)", () => {
    expect(onReport("spec", { kind: "questions", issues: [8, 9] }, cfg)).toEqual({ add: [], remove: [LABELS.building, LABELS.awaitingApproval, LABELS.changesRequested] });
  });

  it("F7.1: a request's other BLOCKED endings, and a report a stage doesn't expect, are left to blocked.ts", () => {
    // Near misses of a request's two expected BLOCKED endings are plain BLOCKED.
    for (const line of ["BLOCKED: x", "BLOCKED: diff too big to post", "BLOCKED: criteria unclear", "BLOCKED: criteria unclear; proposed:   ", "BLOCKED: too bigger"]) {
      expect(onReport("request", { kind: "blocked", line }, cfg), line).toBeNull();
    }
    expect(onReport("spec", { kind: "blocked", line: "BLOCKED: no network" }, cfg)).toBeNull();
    expect(onReport("spec", done, cfg)).toBeNull();
    expect(onReport("request", { kind: "questions", issues: [8] }, cfg)).toBeNull();
    expect(onReport(null, { kind: "questions", issues: [8] }, cfg)).toBeNull();
  });

  const awaiting = (doc: "spec" | "plan") => ({ kind: "awaitingApproval", doc, path: `docs/${doc}s/x.md`, prUrl: "https://github.com/acme/widget/pull/20" }) as const;
  const tracked: RunResult = { kind: "tracked", issues: [21, 22] };
  const AWAIT = { add: [LABELS.awaitingApproval], remove: [LABELS.building, LABELS.approved, LABELS.changesRequested] };

  it("F5.1: a spec or plan run that ends AWAITING_APPROVAL for its own document awaits approval, losing building, approved and changes requested", () => {
    expect(onReport("spec", awaiting("spec"), cfg)).toEqual(AWAIT);
    expect(onReport("plan", awaiting("plan"), cfg)).toEqual(AWAIT);
    // The other document, or from a stage with no approval gate, isn't expected.
    expect(onReport("spec", awaiting("plan"), cfg)).toBeNull();
    expect(onReport("plan", awaiting("spec"), cfg)).toBeNull();
    expect(onReport("request", awaiting("spec"), cfg)).toBeNull();
    expect(onReport(null, awaiting("spec"), cfg)).toBeNull();
  });

  it("F6.2: a revise run's report is handled as for its stage, and loses changes requested", () => {
    expect(onReport("spec", awaiting("spec"), cfg, "revise")).toEqual(AWAIT);
    expect(onReport("plan", awaiting("plan"), cfg, "revise")).toEqual(AWAIT);
    expect(onReport("plan", tracked, cfg, "revise")).toBeNull();
  });

  it("F6.5 (owner decision): a revise run that ends QUESTIONS loses only building, so once they're answered it revises again", () => {
    for (const stage of ["spec", "plan"] as const) {
      const relabel = onReport(stage, { kind: "questions", issues: [30] }, cfg, "revise");
      expect(relabel, stage).toEqual({ add: [], remove: [LABELS.building] });
      // The labels left still give a revise, so the next run carries the Revise: line (F6.1).
      const after = [cfg.labels[stage], LABELS.awaitingApproval, LABELS.changesRequested, LABELS.building].filter((l) => !relabel!.remove.includes(l));
      expect(gateOf(stage, after, cfg), stage).toBe("revise");
    }
  });

  it("F5.5: an approved plan's run that ends TRACKED moves to tracking, losing plan, awaiting approval, approved and building", () => {
    expect(onReport("plan", tracked, cfg, "approved")).toEqual({
      add: [LABELS.tracking], remove: [LABELS.building, LABELS.plan, LABELS.awaitingApproval, LABELS.approved, LABELS.changesRequested],
    });
    // Each row has its own endings: TRACKED only after the plan's approval, which expects nothing else.
    expect(onReport("plan", tracked, cfg)).toBeNull();
    expect(onReport("spec", tracked, cfg)).toBeNull();
    expect(onReport("plan", awaiting("plan"), cfg, "approved")).toBeNull();
    expect(onReport("plan", { kind: "questions", issues: [30] }, cfg, "approved")).toBeNull();
  });

  it("leaves any other ending to part 1's handling (blocked.ts)", () => {
    expect(onReport(null, { kind: "blocked", line: "BLOCKED: x" }, cfg)).toBeNull();
    expect(onReport("request", { kind: "failed", exitCode: 1, tail: [] }, cfg)).toBeNull();
    expect(onReport("request", { kind: "timedOut", minutes: 1 }, cfg)).toBeNull();
  });
});
