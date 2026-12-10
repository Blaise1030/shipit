// The stage table as data (intake spec § The stages): an issue's stage, the prompt its run gets,
// and what the factory writes when that run reports. A ready issue (part 1) has no stage: null.
// This slice runs the request row's /buildkit; later slices add spec, plan and their endings.
import type { FactoryConfig, Models } from "./config.ts";
import { modelArgs } from "./models.ts";
import { ORCHESTRATOR_LINE, type RunResult } from "./runner.ts";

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

export interface PromptOptions { models: Models }

/** The run's whole prompt. A ready issue and a request both run /buildkit, with the models as its arguments (P1-F1.4). */
export function promptFor(stage: Stage | null, issue: number, opts: PromptOptions): string {
  if (stage !== null && stage !== "request") throw new Error(`the ${stage} stage has no run yet`);
  return `/buildkit #${issue}${modelArgs(opts.models)}\n\n${ORCHESTRATOR_LINE}`;
}

/** Whether a run exists for `stage` yet: resume and claim leave the others alone. */
export function hasRun(stage: Stage | null): boolean {
  return stage === null || stage === "request";
}

export interface Relabel { add: string[]; remove: string[] }

/**
 * The labels the factory writes when a run of `stage` reports `result`, or null when part 1's
 * handling (blocked.ts) applies. A request keeps its label while it runs, so a BLOCKED request
 * gets blocked here: without it, the next poll would claim it again.
 */
export function onReport(stage: Stage | null, result: RunResult, cfg: FactoryConfig): Relabel | null {
  const { building, blocked, inReview } = cfg.labels;
  const stageLabel = stage === null ? [] : [cfg.labels[stage]];
  if (result.kind === "done") return { add: [inReview], remove: [building, ...stageLabel] };
  if (result.kind === "blocked" && stage === "request") return { add: [blocked], remove: [building] };
  return null;
}
