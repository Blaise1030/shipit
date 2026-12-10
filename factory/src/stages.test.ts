import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import { ORCHESTRATOR_LINE, ORCHESTRATOR_SENTENCE, SHIPKIT_LINE } from "./runner.ts";
import { conflicting, onReport, promptFor, stageOf } from "./stages.ts";

const LABELS = { ...DEFAULT_LABELS, request: "q:request", spec: "q:spec", building: "q:building", inReview: "q:review", blocked: "q:blocked", ready: "q:ready", question: "q:question" };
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

  it("F4.2: adds Answers: #a, #b naming the answered questions, for a request and a spec", () => {
    expect(promptFor("spec", 7, { models: {}, answers: [8, 9] }, cfg).split("\n").at(-1)).toBe("Answers: #8, #9");
    expect(promptFor("request", 10, { models: {}, answers: [11] }, cfg).split("\n").at(-1)).toBe("Answers: #11");
    expect(promptFor("request", 10, { models: {}, answers: [] }, cfg)).not.toContain("Answers:");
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

  it("a request that ends BLOCKED gets blocked, so it keeps request but isn't claimed again", () => {
    expect(onReport("request", { kind: "blocked", line: "BLOCKED: x" }, cfg)).toEqual({ add: [LABELS.blocked], remove: [LABELS.building] });
  });

  it("F3.1: a request that ends BLOCKED: too big moves to spec, losing request, building and blocked", () => {
    expect(onReport("request", { kind: "blocked", line: "BLOCKED: too big, 3 outcomes (a, b, c); run /shipkit #7" }, cfg))
      .toEqual({ add: [LABELS.spec], remove: [LABELS.building, LABELS.request, LABELS.blocked] });
  });

  it("F3.2: a request that ends BLOCKED: criteria unclear keeps request, loses building, and asks the proposal as a question", () => {
    expect(onReport("request", { kind: "blocked", line: "BLOCKED: criteria unclear; proposed: Given a, when b, then c" }, cfg))
      .toEqual({ add: [], remove: [LABELS.building], createQuestion: "Given a, when b, then c" });
  });

  it("F3.4: a spec run that ends QUESTIONS keeps spec and only loses building", () => {
    expect(onReport("spec", { kind: "questions", issues: [8, 9] }, cfg)).toEqual({ add: [], remove: [LABELS.building] });
  });

  it("a request's other BLOCKED endings add blocked; a report a stage doesn't expect is left to blocked.ts", () => {
    // Near misses of a request's two expected BLOCKED endings are plain BLOCKED.
    for (const line of ["BLOCKED: diff too big to post", "BLOCKED: criteria unclear", "BLOCKED: criteria unclear; proposed:   ", "BLOCKED: too bigger"]) {
      expect(onReport("request", { kind: "blocked", line }, cfg), line).toEqual({ add: [LABELS.blocked], remove: [LABELS.building] });
    }
    expect(onReport("spec", { kind: "blocked", line: "BLOCKED: no network" }, cfg)).toBeNull();
    expect(onReport("spec", done, cfg)).toBeNull();
    expect(onReport("request", { kind: "questions", issues: [8] }, cfg)).toBeNull();
    expect(onReport(null, { kind: "questions", issues: [8] }, cfg)).toBeNull();
  });

  it("leaves any other ending to part 1's handling (blocked.ts)", () => {
    expect(onReport(null, { kind: "blocked", line: "BLOCKED: x" }, cfg)).toBeNull();
    expect(onReport("request", { kind: "failed", exitCode: 1, tail: [] }, cfg)).toBeNull();
    expect(onReport("request", { kind: "timedOut", minutes: 1 }, cfg)).toBeNull();
  });
});
