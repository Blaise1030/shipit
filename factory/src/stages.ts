// The stage table as data (intake spec § The stages): an issue's stage, the gate its run answers,
// the prompt its run gets, and what the factory writes when that run reports. A ready issue (part 1)
// has no stage: null. Tracking has no run.
import type { FactoryConfig, Models } from "./config.ts";
import { modelArgs } from "./models.ts";
import { ORCHESTRATOR_LINE, ORCHESTRATOR_SENTENCE, SHIPKIT_LINE, type RunResult } from "./runner.ts";

export type Stage = "request" | "spec" | "plan" | "tracking";

const STAGES: readonly Stage[] = ["request", "spec", "plan", "tracking"];

/** Marks the comment the factory posts when a spec or plan awaits approval (F5.1); a Revise: line names it (F6.1). */
export const AWAITING_MARKER = "<!-- shipit-factory:awaiting -->";

/** The role of the issue's stage label, or null when it has none (a ready issue). Rule 4's conflicts are conflicting()'s. */
export function stageOf(labels: string[], cfg: FactoryConfig): Stage | null {
  return STAGES.find((stage) => labels.includes(cfg.labels[stage])) ?? null;
}

/** Rule 4: the names of ready, request, spec, plan and tracking the issue has, when it has more than one; else []. */
export function conflicting(labels: string[], cfg: FactoryConfig): string[] {
  const names = (["ready", ...STAGES] as const).map((role) => cfg.labels[role]).filter((name) => labels.includes(name));
  return names.length > 1 ? names : [];
}

/**
 * The gate a run answers: "approved" (an approved plan is tracked) or "revise" (changes requested),
 * null for a run with no gate. A run's gate decides its prompt and which endings its row expects.
 */
export type Gate = "approved" | "revise" | null;

/**
 * Rules 2 and 5, read from the labels alone (who added them is trust.ts's): the gate a spec or plan
 * would run for, or "waiting" while its document awaits the owner. Changes requested wins over
 * approved. A spec's approval has no run (F5.2): the poll moves it to plan, so it waits here.
 */
export function gateOf(stage: Stage | null, labels: string[], cfg: FactoryConfig): Gate | "waiting" {
  const { awaitingApproval, approved, changesRequested } = cfg.labels;
  if ((stage !== "spec" && stage !== "plan") || !labels.includes(awaitingApproval)) return null;
  if (labels.includes(changesRequested)) return "revise";
  if (stage === "plan" && labels.includes(approved)) return "approved";
  return "waiting";
}

/** The approval line a run of `stage` for `gate` carries: a plan's spec is approved; an approved plan's plan is too. */
export function approvalOf(stage: Stage | null, gate: Gate): "spec" | "plan" | null {
  if (stage !== "plan") return null;
  return gate === "approved" ? "plan" : "spec";
}

/**
 * `answers`: the closed question sub-issues of the issue (F4.2), for its `Answers:` line.
 * `approved`: which document the owner approved, for its approval line (F5.3, F5.4).
 * `revise`: the feature's PR, for the `Revise:` line (F6.1).
 */
export interface PromptOptions { models: Models; answers?: number[]; approved?: "spec" | "plan" | null; revise?: string | null }

/**
 * The run's whole prompt (spec § Approach, "Prompt lines"). A ready issue and a request run /buildkit,
 * a spec /shipkit spec and a plan /shipkit plan, each with the models as its arguments (P1-F1.4). Then the
 * orchestrator lines, the label line (so the skills use the names from shipit.yml), the approval line,
 * the answered questions and the Revise: line, each only when it applies.
 */
export function promptFor(stage: Stage | null, issue: number, opts: PromptOptions, cfg: FactoryConfig): string {
  if (!hasRun(stage)) throw new Error(`the ${stage} stage has no run`);
  const shipkit = stage === "spec" || stage === "plan";
  const command = shipkit ? `/shipkit ${stage} #${issue}` : `/buildkit #${issue}`;
  const orchestrator = shipkit ? `${ORCHESTRATOR_SENTENCE} ${SHIPKIT_LINE}` : ORCHESTRATOR_LINE;
  const lines = [`${command}${modelArgs(opts.models)}`, "", orchestrator, `Labels: ready=${cfg.labels.ready} question=${cfg.labels.question}`];
  if (opts.approved) lines.push(`The owner approved the ${opts.approved}.`);
  if (opts.answers?.length) lines.push(`Answers: ${opts.answers.map((n) => `#${n}`).join(", ")}`);
  if (opts.revise) lines.push(`Revise: address the comments on #${issue} and on ${opts.revise} made after the latest comment marked ${AWAITING_MARKER}`);
  return lines.join("\n");
}

/** Whether `stage` has a run: a tracking parent never does (F8.4). */
export function hasRun(stage: Stage | null): boolean {
  return stage !== "tracking";
}

/** `createQuestion`: the criteria a request's run proposed, asked as one question sub-issue (F3.2) before relabelling. */
export interface Relabel { add: string[]; remove: string[]; createQuestion?: string }

const TOO_BIG = /^BLOCKED: too big\b/;
const CRITERIA_UNCLEAR = /^BLOCKED: criteria unclear; proposed: (.*\S.*)$/;

/**
 * The labels the factory writes when a run of `stage` for `gate` reports `result` (the stage table),
 * or null when blocked.ts applies: a failure, a timeout, or a report its row doesn't expect. Too big
 * and criteria unclear are a request's expected endings: it moves to spec, or waits on its question
 * (rule 2). Any other BLOCKED is rule 6's, as for every stage: blocked.ts blocks it with a comment
 * saying how to retry (F7.1). A spec or plan's report removes changes requested (F6.2) and, unless
 * it awaits approval again, awaiting approval (rule 6), except a revise run's QUESTIONS, which keeps
 * both (F6.5); awaiting approval removes any approved and changes requested (rule 5).
 */
export function onReport(stage: Stage | null, result: RunResult, cfg: FactoryConfig, gate: Gate = null): Relabel | null {
  const { building, blocked, inReview, request, spec, plan, tracking, awaitingApproval, approved, changesRequested } = cfg.labels;
  if (stage === null && result.kind === "done") return { add: [inReview], remove: [building] };
  if (stage === "request") {
    if (result.kind === "done") return { add: [inReview], remove: [building, request] };
    if (result.kind !== "blocked") return null;
    if (TOO_BIG.test(result.line)) return { add: [spec], remove: [building, request, blocked] };
    const unclear = CRITERIA_UNCLEAR.exec(result.line);
    if (unclear) return { add: [], remove: [building], createQuestion: unclear[1]!.trim() };
    return null;
  }
  if (stage === "plan" && gate === "approved") {
    if (result.kind === "tracked") return { add: [tracking], remove: [building, plan, awaitingApproval, approved, changesRequested] };
    return null;
  }
  if (stage === "spec" || stage === "plan") {
    // F6.5: a revise run's questions keep its gate, so once they're answered (rule 2 holds it until
    // then) the next run still revises with the Revise: line and the round's comments.
    if (result.kind === "questions") return { add: [], remove: gate === "revise" ? [building] : [building, awaitingApproval, changesRequested] };
    if (result.kind === "awaitingApproval" && result.doc === stage) return { add: [awaitingApproval], remove: [building, approved, changesRequested] };
  }
  return null;
}
