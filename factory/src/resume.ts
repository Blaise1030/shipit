// Resume after a restart (F3.4). An issue still labelled building when the factory starts
// lost its run with the last process. The first poll lists them; each takes a free slot,
// oldest first and ahead of ready issues, and runs again in its existing worktree, where
// buildkit's State table picks up the branch or PR already there. Only that first list is
// resumed: an issue labelled building later is this process's own claim, never an orphan.
import { freeSlots, oldestFirst } from "./queue.ts";
import type { Factory } from "./poll.ts";
import { isWatching } from "./repoHealth.ts";
import { conflicting, gateOf, hasRun, stageOf } from "./stages.ts";
import { mayActOn } from "./trust.ts";
import { trustedGate } from "./gates.ts";

/** Per factory: leftovers from the start-up list still waiting for a slot. Unset until the first poll. */
const leftovers = new WeakMap<Factory, Set<string>>();

const key = (c: { repo: string; issue: number }) => `${c.repo}#${c.issue}`;

/** Claims leftover building issues into the free slots; their labels stay as they are. */
export async function resumeLeftovers(f: Factory): Promise<void> {
  let left = leftovers.get(f);
  if (left !== undefined && (left.size === 0 || freeSlots(f) <= 0)) return;
  // Re-read while some wait, so one the owner relabelled meanwhile isn't run.
  const building = await oldestFirst(f, f.config.labels.building);
  if (left === undefined) leftovers.set(f, (left = new Set(building.map(key))));
  const still = new Set(building.map(key));
  for (const k of left) if (!still.has(k)) left.delete(k);
  for (const w of building) {
    if (freeSlots(f) <= 0) return;
    // A repo that isn't watching (repo health) keeps its leftovers until it is.
    if (!isWatching(f, w.repo)) continue;
    if (!left.has(key(w))) continue;
    // A stage with no run (tracking), conflicting stage labels (rule 4; the claim step comments), or a
    // document awaiting a gate nobody set (rules 2 and 5) is left as it is.
    const stage = stageOf(w.labels, f.config);
    if (!hasRun(stage) || conflicting(w.labels, f.config).length || gateOf(stage, w.labels, f.config) === "waiting") { left.delete(key(w)); continue; }
    // Anyone with triage access can add building too (F9.1, extended): resume only the factory's own
    // or a collaborator's. One GitHub can't answer for stays a leftover and is tried next poll.
    const may = await mayActOn(f, w.repo, w.issue, f.config.labels.building);
    if (may === "unknown") continue;
    // F9.1: so with the gate. Its labels may have changed while no factory ran, so it's read again here.
    const gate = may === "yes" ? await trustedGate(f, w.repo, w.issue, stage, w.labels) : null;
    if (gate === "unknown") continue;
    left.delete(key(w));
    if (may === "no" || gate === "waiting") continue;
    // F2.3, F6.2: the run its labels give, with any approval or Revise: line.
    f.claimed.push({ repo: w.repo, clone: w.clone, issue: w.issue, stage, gate, models: w.models, invalid: w.invalid });
    f.log(`${key(w)} resuming: building with no run`);
  }
}
