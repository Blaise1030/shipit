// The queue: which ready issues and requests get the free build slots. Order is each issue's
// creation time across every watched repo, read from one `gh issue list` per repo and label (spec
// § Approach); GitHub holds the queue, so nothing is stored here. Issues left waiting are not touched.
import type { Models } from "./config.ts";
import { resolveModels } from "./models.ts";
import type { Factory } from "./poll.ts";
import { conflicting, stageOf, type Stage } from "./stages.ts";
import { mayActOn } from "./trust.ts";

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
    for (const label of labels) {
      for (const i of await f.github.issuesWithLabel(repo.github, label)) {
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

/**
 * Takes the oldest ready issues and requests, in one queue, into the free slots: building on.
 * A ready issue loses ready and blocked; a request keeps request (rule 3), so one with building or
 * blocked is already claimed or waiting for a retry (rule 2). An issue with more than one stage
 * label is never claimed (rule 4). The label counts only from a collaborator with write access
 * (F9); one that isn't is skipped, with a comment.
 */
export async function claimOldest(f: Factory): Promise<void> {
  const { ready, request, blocked, building } = f.config.labels;
  // An issue already claimed or running keeps its one slot, even if it gets ready back.
  const taken = new Set([...f.claimed, ...f.active].map((c) => `${c.repo}#${c.issue}`));
  for (const w of await oldestFirst(f, ready, request)) {
    if (taken.has(`${w.repo}#${w.issue}`)) continue;
    const conflict = conflicting(w.labels, f.config);
    if (conflict.length) { await noteConflict(f, w, conflict); continue; }
    const stage: Stage | null = stageOf(w.labels, f.config);
    if (stage === "request" && (w.labels.includes(building) || w.labels.includes(blocked))) continue;
    if (freeSlots(f) <= 0) continue;
    if ((await mayActOn(f, w.repo, w.issue, stage === null ? ready : request)) !== "yes") continue;
    await f.github.setLabels(w.repo, w.issue, [building], stage === null ? [ready, blocked] : []);
    f.claimed.push({ repo: w.repo, clone: w.clone, issue: w.issue, stage, models: w.models, invalid: w.invalid });
    f.log(`${w.repo}#${w.issue} claimed`);
  }
}
