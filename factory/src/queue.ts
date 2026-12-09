// The queue: which ready issues get the free build slots. Order is each issue's creation
// time across every watched repo, read from one `gh issue list` per repo (spec § Approach);
// GitHub holds the queue, so nothing is stored here. Issues left waiting are not touched.
import type { Models } from "./config.ts";
import { resolveModels } from "./models.ts";
import type { Factory } from "./poll.ts";

interface Waiting { repo: string; clone: string; issue: number; createdAt: number; models: Models }

/** Free build slots: the limit minus runs active and claims not yet started. */
export function freeSlots(f: Factory): number {
  return f.config.concurrency - f.active.length - f.claimed.length;
}

/** Ready issues across every watched repo, oldest first; ties keep config and list order. */
export async function readyOldestFirst(f: Factory): Promise<Waiting[]> {
  const waiting: Waiting[] = [];
  for (const repo of f.config.repos) {
    for (const i of await f.github.issuesWithLabel(repo.github, f.config.labels.ready)) {
      // An unreadable time sorts last rather than jumping the queue.
      const at = Date.parse(i.createdAt);
      waiting.push({
        repo: repo.github, clone: repo.path, issue: i.number, createdAt: Number.isNaN(at) ? Infinity : at,
        models: resolveModels(i.body, repo.models, f.config.models),
      });
    }
  }
  return waiting.sort((a, b) => a.createdAt - b.createdAt);
}

/** Takes the oldest ready issues into the free slots: building on, ready and blocked off. */
export async function claimOldest(f: Factory): Promise<void> {
  if (freeSlots(f) <= 0) return;
  const { ready, blocked, building } = f.config.labels;
  for (const w of await readyOldestFirst(f)) {
    if (freeSlots(f) <= 0) return;
    await f.github.setLabels(w.repo, w.issue, [building], [ready, blocked]);
    f.claimed.push({ repo: w.repo, clone: w.clone, issue: w.issue, models: w.models });
    f.log(`${w.repo}#${w.issue} claimed`);
  }
}
