// The queue: which ready issues get the free build slots. Order is each issue's creation
// time across every watched repo, read from one `gh issue list` per repo (spec § Approach);
// GitHub holds the queue, so nothing is stored here. Issues left waiting are not touched.
import type { Models } from "./config.ts";
import { resolveModels } from "./models.ts";
import type { Factory } from "./poll.ts";
import { noteUntrusted, trusted } from "./trust.ts";

interface Waiting { repo: string; clone: string; issue: number; createdAt: number; models: Models; invalid?: string }

/** Free build slots: the limit minus runs active and claims not yet started. */
export function freeSlots(f: Factory): number {
  return f.config.concurrency - f.active.length - f.claimed.length;
}

/** Open issues with `label` across every watched repo, oldest first; ties keep config and list order. */
export async function oldestFirst(f: Factory, label: string): Promise<Waiting[]> {
  const waiting: Waiting[] = [];
  for (const repo of f.config.repos) {
    for (const i of await f.github.issuesWithLabel(repo.github, label)) {
      // An unreadable time sorts last rather than jumping the queue.
      const at = Date.parse(i.createdAt);
      const resolved = resolveModels(i.body, repo.models, f.config.models);
      waiting.push({
        repo: repo.github, clone: repo.path, issue: i.number, createdAt: Number.isNaN(at) ? Infinity : at,
        ...("invalid" in resolved ? { models: {}, invalid: resolved.invalid } : { models: resolved.models }),
      });
    }
  }
  return waiting.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Whether `issue` may be claimed for `label` (F9). One that isn't gets its comment once. A check
 * GitHub can't answer counts as no, with a warning, so one issue can't stop every claim.
 */
async function readiedByCollaborator(f: Factory, repo: string, issue: number, label: string): Promise<boolean> {
  try {
    if (await trusted(f.github, repo, issue, label)) return true;
    if (await noteUntrusted(f.github, repo, issue, label)) f.log(`${repo}#${issue} ignored: ${label} added without write access`);
  } catch (err) {
    f.warn(`${repo}#${issue} not claimed, checking ${label} failed; retrying next poll: ${(err as Error).message}`);
  }
  return false;
}

/**
 * Takes the oldest ready issues into the free slots: building on, ready and blocked off. Ready
 * counts only from a collaborator with write access (F9); one that isn't is skipped, with a comment.
 */
export async function claimOldest(f: Factory): Promise<void> {
  const { ready, blocked, building } = f.config.labels;
  // An issue already claimed or running keeps its one slot, even if it gets ready back.
  const taken = new Set([...f.claimed, ...f.active].map((c) => `${c.repo}#${c.issue}`));
  for (const w of await oldestFirst(f, ready)) {
    if (freeSlots(f) <= 0) return;
    if (taken.has(`${w.repo}#${w.issue}`)) continue;
    if (!(await readiedByCollaborator(f, w.repo, w.issue, ready))) continue;
    await f.github.setLabels(w.repo, w.issue, [building], [ready, blocked]);
    f.claimed.push({ repo: w.repo, clone: w.clone, issue: w.issue, models: w.models, invalid: w.invalid });
    f.log(`${w.repo}#${w.issue} claimed`);
  }
}
