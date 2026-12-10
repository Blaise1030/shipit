// The queue: which ready issues and requests get the free build slots. Order is each issue's
// creation time across every watched repo, read from one `gh issue list` per repo and label (spec
// § Approach); GitHub holds the queue, so nothing is stored here. Issues left waiting are not touched.
import type { Models } from "./config.ts";
import { resolveModels } from "./models.ts";
import type { Factory } from "./poll.ts";
import { conflicting, gateOf, hasRun, stageOf, type Stage } from "./stages.ts";
import { questionsOf } from "./questions.ts";
import { mayActOn, UNTRUSTED_MARKER } from "./trust.ts";
import { trustedGate } from "./gates.ts";

interface Waiting { repo: string; clone: string; issue: number; createdAt: number; labels: string[]; models: Models; invalid?: string }

/** Free build slots: the limit minus runs active and claims not yet started. */
export function freeSlots(f: Factory): number {
  return f.config.concurrency - f.active.length - f.claimed.length;
}

/** Open issues with any of `labels` across every watched repo, each once, oldest first; ties keep config and list order. */
export async function oldestFirst(f: Factory, ...labels: string[]): Promise<Waiting[]> {
  const waiting: Waiting[] = [];
  for (const repo of f.config.repos) {
    const seen = new Set<number>();
    // One list per label, read at once; kept in label order.
    const lists = await Promise.all(labels.map((label) => f.github.issuesWithLabel(repo.github, label)));
    for (const list of lists) {
      for (const i of list) {
        if (seen.has(i.number)) continue;
        seen.add(i.number);
        // An unreadable time sorts last rather than jumping the queue.
        const at = Date.parse(i.createdAt);
        const resolved = resolveModels(i.body, repo.models, f.config.models);
        waiting.push({
          repo: repo.github, clone: repo.path, issue: i.number, createdAt: Number.isNaN(at) ? Infinity : at, labels: i.labels,
          ...("invalid" in resolved ? { models: {}, invalid: resolved.invalid } : { models: resolved.models }),
        });
      }
    }
  }
  return waiting.sort((a, b) => a.createdAt - b.createdAt);
}

export const CONFLICT_MARKER = "<!-- shipit-factory:conflict -->";

/** Rule 4: says once per issue, in a marked comment, which stage labels it has too many of. A failure only warns. */
async function noteConflict(f: Factory, w: Waiting, names: string[]): Promise<void> {
  try {
    if (await f.github.hasCommentWithMarker(w.repo, w.issue, CONFLICT_MARKER)) return;
    await f.github.comment(
      w.repo,
      w.issue,
      `${CONFLICT_MARKER}\nThe factory won't run this issue: it has ${names.map((n) => `\`${n}\``).join(", ")}, and an issue may have only one of these. Remove all but one.`,
    );
    f.log(`${w.repo}#${w.issue} not claimed: conflicting labels ${names.join(", ")}`);
  } catch (err) {
    f.warn(`${w.repo}#${w.issue} couldn't comment on its conflicting labels: ${(err as Error).message}`);
  }
}

/** Permissions that may steer the factory, as trust.ts counts them. */
const STEERS: readonly string[] = ["write", "maintain", "admin"];

/**
 * F9.1, removal of blocked: a stage (request, spec, plan) keeps its label when blocked, so removing blocked retries it.
 * That counts only from the factory's own user or a collaborator with write access; otherwise the
 * issue gets the untrusted-label comment once. "unknown" when GitHub can't answer (with a warning).
 */
async function unblockTrusted(f: Factory, w: Waiting): Promise<"yes" | "no" | "unknown"> {
  const { blocked } = f.config.labels;
  try {
    const actor = await f.github.labelActor(w.repo, w.issue, blocked, "removed");
    // No removal is the latest blocked event: the request was never unblocked.
    if (actor === null) return "yes";
    if (actor.toLowerCase() === (await f.github.viewer()).toLowerCase()) return "yes";
    if (STEERS.includes(await f.github.permission(w.repo, actor))) return "yes";
    if (!(await f.github.hasCommentWithMarker(w.repo, w.issue, UNTRUSTED_MARKER))) {
      await f.github.comment(
        w.repo,
        w.issue,
        `${UNTRUSTED_MARKER}\nThe factory didn't retry this issue: whoever removed \`${blocked}\` last doesn't have write access to this repo. A collaborator with write access must remove it for the factory to run it again.`,
      );
      f.log(`${w.repo}#${w.issue} ignored: ${blocked} removed without write access`);
    }
    return "no";
  } catch (err) {
    f.warn(`${w.repo}#${w.issue} skipped: checking who removed ${blocked} failed, retrying next poll: ${(err as Error).message}`);
    return "unknown";
  }
}

/**
 * Rules 1 and 2, F3.5: whether a stage's issue waits on a question (open, or closed without a trusted answered).
 * answer (with a warning): the issue isn't claimed this poll, and the others still are.
 */
async function openQuestions(f: Factory, repo: string, issue: number): Promise<"none" | "some" | "unknown"> {
  try {
    const q = await questionsOf(f.github, repo, issue, f.config.labels);
    return q.open.length || q.unanswered.length ? "some" : "none";
  } catch (err) {
    f.warn(`${repo}#${issue} skipped: listing its questions failed, retrying next poll: ${(err as Error).message}`);
    return "unknown";
  }
}

/**
 * Takes the oldest runnable ready issues, requests, specs and plans, in one queue, into the free slots:
 * building on. A ready issue loses ready and blocked; a stage keeps its label (rule 3), so one with
 * building or blocked is already claimed or waiting for a retry, and one with an open question waits
 * for its answer (rule 2). A spec or plan awaiting approval waits for its gate: changes requested
 * runs it with Revise:, and an approved plan runs to be tracked (gateOf). An issue with more than one
 * stage label is never claimed (rule 4), so tracking is listed too, to find conflicts; it has no run.
 * The stage and gate labels count only from a collaborator with write access (F9); one that isn't is
 * skipped, with a comment. So does the removal of a stage's blocked.
 */
export async function claimOldest(f: Factory): Promise<void> {
  const { ready, request, spec, plan, tracking, blocked, building } = f.config.labels;
  // An issue already claimed or running keeps its one slot, even if it gets ready back.
  const taken = new Set([...f.claimed, ...f.active].map((c) => `${c.repo}#${c.issue}`));
  for (const w of await oldestFirst(f, ready, request, spec, plan, tracking)) {
    if (taken.has(`${w.repo}#${w.issue}`)) continue;
    if (f.held?.(w.repo, w.issue)) continue; // F2.8: a Terminal session is in its worktree
    const conflict = conflicting(w.labels, f.config);
    if (conflict.length) { await noteConflict(f, w, conflict); continue; }
    const stage: Stage | null = stageOf(w.labels, f.config);
    if (!hasRun(stage)) continue;
    if (stage !== null && (w.labels.includes(building) || w.labels.includes(blocked))) continue;
    // Rules 2 and 5: a document awaiting approval waits for its gate (settleGates moves an approved spec).
    if (gateOf(stage, w.labels, f.config) === "waiting") continue;
    if (freeSlots(f) <= 0) continue;
    if (stage !== null && (await openQuestions(f, w.repo, w.issue)) !== "none") continue;
    if ((await mayActOn(f, w.repo, w.issue, stage === null ? ready : f.config.labels[stage])) !== "yes") continue;
    // F9.1: a gate counts only from a collaborator, like the stage label.
    const gate = await trustedGate(f, w.repo, w.issue, stage, w.labels);
    if (gate === "waiting" || gate === "unknown") continue;
    if (stage !== null && (await unblockTrusted(f, w)) !== "yes") continue;
    await f.github.setLabels(w.repo, w.issue, [building], stage === null ? [ready, blocked] : []);
    f.claimed.push({ repo: w.repo, clone: w.clone, issue: w.issue, stage, gate, models: w.models, invalid: w.invalid });
    f.log(`${w.repo}#${w.issue} claimed`);
  }
}
