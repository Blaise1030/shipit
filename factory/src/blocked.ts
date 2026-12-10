// What the factory writes when a run ends without DONE (spec § Who writes what).
// BLOCKED: buildkit has labelled and commented, so the factory only frees the issue.
// A failure or a timeout: buildkit couldn't, so the factory blocks it with one comment.
import type { Run, RunResult } from "./runner.ts";
import type { Factory } from "./poll.ts";
import type { Stage } from "./stages.ts";

type Unfinished = Exclude<RunResult, { kind: "done" }>;

export interface EndedRun { repo: string; issue: number; run: Run }

/** GitHub refuses a comment over 65,536 characters; this leaves room for the rest of it. */
const MAX_TAIL_CHARS = 60_000;

/**
 * Relabels first: if that fails, the caller keeps the run and the next poll tries again. A
 * comment that fails after it (a locked issue) only warns, so one issue can't stop every poll.
 */
export async function settleUnfinished(f: Factory, a: EndedRun, result: Unfinished): Promise<void> {
  const { blocked, building } = f.config.labels;
  if (result.kind === "blocked") {
    await f.github.setLabels(a.repo, a.issue, [], [building]);
    f.log(`${a.repo}#${a.issue} blocked: ${result.line}`);
    return;
  }
  await f.github.setLabels(a.repo, a.issue, [blocked], [building]);
  try {
    await f.github.comment(a.repo, a.issue, blockComment(result, a.run.logFile));
  } catch (err) {
    f.warn(`${a.repo}#${a.issue} couldn't comment why it's blocked: ${(err as Error).message}`);
  }
  f.warn(`${a.repo}#${a.issue} ${reason(result)}; marked ${blocked}; log ${a.run.logFile}`);
}

/**
 * Blocks a claimed issue whose run can't start in a way the next poll won't fix (its worktree
 * path holds something else, or its Models line names an invalid build model), with one comment
 * giving `why` and what to `fix`. Same relabel-then-comment order.
 * False when the relabel fails, so the caller keeps the claim and the next poll tries again.
 */
export async function blockUnstartable(f: Factory, c: { repo: string; issue: number; stage: Stage | null }, why: string, fix: string): Promise<boolean> {
  const { blocked, building } = f.config.labels;
  try {
    await f.github.setLabels(c.repo, c.issue, [blocked], [building]);
  } catch (err) {
    f.warn(`${c.repo}#${c.issue} couldn't be marked ${blocked}: ${(err as Error).message}`);
    return false;
  }
  // A request keeps its label, so removing blocked retries it; a ready issue lost ready at its claim.
  const retry = c.stage === null ? "add the ready label again" : `remove the \`${blocked}\` label`;
  try {
    await f.github.comment(c.repo, c.issue, `shipit-factory: the run couldn't start: ${why}. ${fix}, then ${retry}.`);
  } catch (err) {
    f.warn(`${c.repo}#${c.issue} couldn't comment why it's blocked: ${(err as Error).message}`);
  }
  f.warn(`${c.repo}#${c.issue} couldn't start: ${why}; marked ${blocked}`);
  return true;
}

function reason(result: Exclude<Unfinished, { kind: "blocked" }>): string {
  if (result.kind === "timedOut") return `timed out after ${result.minutes} minutes`;
  const exit = result.exitCode === null ? "no exit code" : `exit ${result.exitCode}`;
  return `ended without a DONE or BLOCKED report (${exit})`;
}

export function blockComment(result: Exclude<Unfinished, { kind: "blocked" }>, logFile: string): string {
  const parts = [`shipit-factory: the run ${reason(result)}.`];
  if (result.kind === "failed") {
    if (result.tail.length === 0) {
      parts.push("It printed no final result.");
    } else {
      const whole = result.tail.join("\n");
      // Keep the end: the report line, or what the run was doing when it stopped.
      const text = whole.length > MAX_TAIL_CHARS ? `…${whole.slice(-MAX_TAIL_CHARS)}` : whole;
      // A fence longer than any backtick run in the text, so the text can't close it.
      const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(Math.max(4, longest + 1));
      parts.push(`Last ${result.tail.length} lines of its final result:\n\n${fence}\n${text}\n${fence}`);
    }
  }
  parts.push(`Log: \`${logFile}\``);
  return parts.join("\n\n");
}
