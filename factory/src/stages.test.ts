import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import { ORCHESTRATOR_LINE } from "./runner.ts";
import { conflicting, onReport, promptFor, stageOf } from "./stages.ts";

const LABELS = { ...DEFAULT_LABELS, request: "q:request", spec: "q:spec", building: "q:building", inReview: "q:review", blocked: "q:blocked" };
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
  it("F2.1: runs /buildkit #<n> for a request as for a ready issue, models inside the prompt, then the orchestrator line", () => {
    expect(promptFor("request", 7, { models: {} })).toBe(`/buildkit #7\n\n${ORCHESTRATOR_LINE}`);
    expect(promptFor("request", 7, { models: { build: "haiku", review: "opus" } }))
      .toBe(`/buildkit #7 --build-model haiku --review-model opus\n\n${ORCHESTRATOR_LINE}`);
    expect(promptFor(null, 8, { models: { build: "sonnet" } })).toBe(`/buildkit #8 --build-model sonnet\n\n${ORCHESTRATOR_LINE}`);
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

  it("leaves any other ending to part 1's handling (blocked.ts)", () => {
    expect(onReport(null, { kind: "blocked", line: "BLOCKED: x" }, cfg)).toBeNull();
    expect(onReport("request", { kind: "failed", exitCode: 1, tail: [] }, cfg)).toBeNull();
    expect(onReport("request", { kind: "timedOut", minutes: 1 }, cfg)).toBeNull();
  });
});
