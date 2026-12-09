// What the factory writes when a run ends without DONE (spec § Who writes what).
// BLOCKED: buildkit has labelled and commented, so the factory only frees the issue.
// A failure or a timeout: buildkit couldn't, so the factory blocks it with one comment.
import type { Run, RunResult } from "./runner.ts";
import type { Factory } from "./poll.ts";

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
