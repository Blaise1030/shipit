// The stage table as data (intake spec § The stages): an issue's stage, the prompt its run gets,
// and what the factory writes when that run reports. A ready issue (part 1) has no stage: null.
// The request and spec rows run here; a later slice adds plan, the gates and their endings.
import type { FactoryConfig, Models } from "./config.ts";
import { modelArgs } from "./models.ts";
import { ORCHESTRATOR_LINE, ORCHESTRATOR_SENTENCE, SHIPKIT_LINE, type RunResult } from "./runner.ts";

export type Stage = "request" | "spec" | "plan" | "tracking";

const STAGES: readonly Stage[] = ["request", "spec", "plan", "tracking"];

/** The role of the issue's stage label, or null when it has none (a ready issue). Rule 4's conflicts are conflicting()'s. */
export function stageOf(labels: string[], cfg: FactoryConfig): Stage | null {
  return STAGES.find((stage) => labels.includes(cfg.labels[stage])) ?? null;
}

/** Rule 4: the names of ready, request, spec, plan and tracking the issue has, when it has more than one; else []. */
export function conflicting(labels: string[], cfg: FactoryConfig): string[] {
  const names = (["ready", ...STAGES] as const).map((role) => cfg.labels[role]).filter((name) => labels.includes(name));
  return names.length > 1 ? names : [];
}

/** `answers`: the closed question sub-issues of the issue (F4.2), for its `Answers:` line. */
export interface PromptOptions { models: Models; answers?: number[] }

/**
 * The run's whole prompt (spec § Approach, "Prompt lines"). A ready issue and a request run /buildkit,
 * a spec /shipkit spec, each with the models as its arguments (P1-F1.4). Then the orchestrator lines,
 * the label line (so the skills use the names from shipit.yml), and the answered questions, if any.
 */
export function promptFor(stage: Stage | null, issue: number, opts: PromptOptions, cfg: FactoryConfig): string {
  if (!hasRun(stage)) throw new Error(`the ${stage} stage has no run yet`);
  const command = stage === "spec" ? `/shipkit spec #${issue}` : `/buildkit #${issue}`;
  const orchestrator = stage === "spec" ? `${ORCHESTRATOR_SENTENCE} ${SHIPKIT_LINE}` : ORCHESTRATOR_LINE;
  const lines = [`${command}${modelArgs(opts.models)}`, "", orchestrator, `Labels: ready=${cfg.labels.ready} question=${cfg.labels.question}`];
  if (opts.answers?.length) lines.push(`Answers: ${opts.answers.map((n) => `#${n}`).join(", ")}`);
  return lines.join("\n");
}

/** Whether a run exists for `stage` yet: resume and claim leave the others alone. */
export function hasRun(stage: Stage | null): boolean {
  return stage === null || stage === "request" || stage === "spec";
}

/** `createQuestion`: the criteria a request's run proposed, asked as one question sub-issue (F3.2) before relabelling. */
export interface Relabel { add: string[]; remove: string[]; createQuestion?: string }

const TOO_BIG = /^BLOCKED: too big\b/;
const CRITERIA_UNCLEAR = /^BLOCKED: criteria unclear; proposed: (.*\S.*)$/;

/**
 * The labels the factory writes when a run of `stage` reports `result` (the stage table), or null
 * when blocked.ts applies: a failure, a timeout, or a report the stage doesn't expect. Too big and
 * criteria unclear are a request's expected endings: it moves to spec, or waits on its question
 * (rule 2). Any other BLOCKED request gets blocked here (buildkit commented why): a request keeps
 * its label while it runs, so without blocked the next poll would claim it again.
 */
export function onReport(stage: Stage | null, result: RunResult, cfg: FactoryConfig): Relabel | null {
  const { building, blocked, inReview, request, spec } = cfg.labels;
  if (stage === null && result.kind === "done") return { add: [inReview], remove: [building] };
  if (stage === "request") {
    if (result.kind === "done") return { add: [inReview], remove: [building, request] };
    if (result.kind !== "blocked") return null;
    if (TOO_BIG.test(result.line)) return { add: [spec], remove: [building, request, blocked] };
    const unclear = CRITERIA_UNCLEAR.exec(result.line);
    if (unclear) return { add: [], remove: [building], createQuestion: unclear[1]!.trim() };
    return { add: [blocked], remove: [building] };
  }
  if (stage === "spec" && result.kind === "questions") return { add: [], remove: [building] };
  return null;
}
