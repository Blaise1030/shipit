// What the factory writes when a run ends without an expected report (spec § Who writes what; intake rule 6).
// A ready issue's BLOCKED: buildkit has labelled and commented, so the factory only frees the issue.
// A stage's unexpected ending, or any failure or timeout: the factory blocks it with one comment.
import type { Run, RunResult } from "./runner.ts";
import type { Factory } from "./poll.ts";
import type { Gate, Stage } from "./stages.ts";

/** A report line other than BLOCKED: one the run ended with on purpose. */
type Finished = { kind: "done" } | { kind: "questions" } | { kind: "awaitingApproval" } | { kind: "tracked" };
type Unfinished = Exclude<RunResult, Finished>;
export type Report = Extract<RunResult, Finished | { kind: "blocked" }>;

/** `gate`: the gate the run answered (stages.ts), which decides what a blocked stage keeps. */
export interface EndedRun { repo: string; issue: number; stage: Stage | null; gate: Gate; run: Run }

/** Whether the run ended with a report line, rather than failing or timing out. */
export function isReport(result: RunResult): result is Report {
  return result.kind !== "failed" && result.kind !== "timedOut";
}

/** The report line a result was read from. */
export function reportLine(result: Report): string {
  if (result.kind === "done") return `DONE: PR ${result.prUrl}`;
  if (result.kind === "blocked") return result.line;
  if (result.kind === "awaitingApproval") return `AWAITING_APPROVAL: ${result.doc} ${result.path}; PR ${result.prUrl}`;
  return `${result.kind === "questions" ? "QUESTIONS" : "TRACKED"}: ${result.issues.map((n) => `#${n}`).join(", ")}`;
}

/**
 * How the owner retries a blocked issue: a request or other stage keeps its label; a ready issue lost
 * ready at its claim. An approved plan's run keeps awaiting approval and approved (freed), so its
 * retry runs the approved plan again to create its sub-issues, not a new draft (F7.5), and the comment says so.
 */
function retryHow(f: Factory, stage: Stage | null, gate: Gate = null): string {
  if (stage === null) return "add the ready label again";
  const remove = `remove the \`${f.config.labels.blocked}\` label`;
  return stage === "plan" && gate === "approved" ? `${remove}: the factory runs the approved plan again to create its sub-issues` : remove;
}

/**
 * The labels a run's issue loses when it is blocked (rule 6, F7.1): building, and a stage's awaiting
 * approval, so the retry drafts the document again. A run that answered a gate keeps awaiting approval
 * and its gate label, so its retry answers the same gate: a revise run revises the same draft (F7.6),
 * and an approved plan's run tracks the approved plan, reusing any sub-issues it already created (F7.5, rule 7).
 */
function freed(f: Factory, a: EndedRun): string[] {
  const { building, awaitingApproval } = f.config.labels;
  return a.stage === null || a.gate !== null ? [building] : [building, awaitingApproval];
}

/**
 * A run that ended with a report line the factory won't act on, for the reason `why`: one its stage
 * doesn't expect (a ready issue or request ending QUESTIONS, a spec ending DONE, any stage's BLOCKED
 * other than a request's too big or criteria unclear), or a QUESTIONS line naming issues that aren't
 * questions. Blocked with one comment quoting the line, saying why and how to retry (F7.1), in the
 * same order as below.
 */
export async function settleUnexpected(f: Factory, a: EndedRun, line: string, why: string): Promise<void> {
  const { blocked } = f.config.labels;
  await f.github.setLabels(a.repo, a.issue, [blocked], freed(f, a));
  try {
    await f.github.comment(a.repo, a.issue, `shipit-factory: the run ended with this report, and ${why}:\n\n${fenced(line)}\n\nTo retry, ${retryHow(f, a.stage, a.gate)}.\n\nLog: \`${a.run.logFile}\``);
  } catch (err) {
    f.warn(`${a.repo}#${a.issue} couldn't comment why it's blocked: ${(err as Error).message}`);
  }
  f.warn(`${a.repo}#${a.issue} ended with ${line} (${why}); marked ${blocked}; log ${a.run.logFile}`);
}

/** `text` in a fence longer than any backtick run in it, so the text can't close it. */
export function fenced(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(4, longest + 1));
  return `${fence}\n${text}\n${fence}`;
}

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
  await f.github.setLabels(a.repo, a.issue, [blocked], freed(f, a));
  try {
    await f.github.comment(a.repo, a.issue, blockComment(result, a.run.logFile, retryHow(f, a.stage, a.gate)));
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
  try {
    await f.github.comment(c.repo, c.issue, `shipit-factory: the run couldn't start: ${why}. ${fix}, then ${retryHow(f, c.stage)}.`);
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

/** `retry`: how the owner retries it (retryHow). */
export function blockComment(result: Exclude<Unfinished, { kind: "blocked" }>, logFile: string, retry: string): string {
  const parts = [`shipit-factory: the run ${reason(result)}.`];
  if (result.kind === "failed") {
    if (result.tail.length === 0) {
      parts.push("It printed no final result.");
    } else {
      const whole = result.tail.join("\n");
      // Keep the end: the report line, or what the run was doing when it stopped.
      const text = whole.length > MAX_TAIL_CHARS ? `…${whole.slice(-MAX_TAIL_CHARS)}` : whole;
      parts.push(`Last ${result.tail.length} lines of its final result:\n\n${fenced(text)}`);
    }
  }
  parts.push(`To retry, ${retry}.`, `Log: \`${logFile}\``);
  return parts.join("\n\n");
}
