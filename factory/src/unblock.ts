// Unblocking (intake spec F8): a tracking parent's waiting slices get ready once their blockers
// close, and the parent closes, with its worktree, once every sub-issue has. Everything is read
// from the parent's sub-issues: GitHub holds the state, so nothing is stored here.
import { existsSync } from "node:fs";
import { WORKTREE_KEPT_MARKER } from "./cleanup.ts";
import type { SubIssue } from "./github.ts";
import type { Factory } from "./poll.ts";
import { worktreePath } from "./poll.ts";
import { conflicting } from "./stages.ts";
import { mayActOn, noteOwnLabel, trustedActor } from "./trust.ts";
import { hasUnsavedWork, removeWorktree } from "./worktree.ts";

/** Marks a slice sub-issue shipkit tracked under the orchestrator (F10.4): only those are readied. */
export const SLICE_MARKER = "<!-- shipit-factory:slice -->";

/** A `Blocked by:` reference: `#n`, or `owner/name#n` (`repo`) for an issue in a named repo. */
export interface Blocker { repo?: string; number: number }

/** The references on a body's `Blocked by:` lines; [] when it has none. */
export function blockersOf(body: string): Blocker[] {
  const lines = body.match(/^Blocked by:.*$/gim) ?? [];
  const refs = lines.flatMap((line) => [...line.matchAll(/(?<![\w/.-])(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/g)]);
  const seen = new Set<string>();
  return refs.map((m) => ({ ...(m[1] ? { repo: m[1] } : {}), number: Number(m[2]) })).filter((b) => {
    const key = `${b.repo ?? ""}#${b.number}`;
    return !seen.has(key) && seen.add(key);
  });
}

const label = (b: Blocker) => `${b.repo ?? ""}#${b.number}`;
const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * F8.1–F8.3 for every open tracking issue in each watched repo. A parent that is claimed or running,
 * has conflicting stage labels (rule 4; the queue comments on those), or whose tracking label the
 * factory may not act on (F9) is left alone. A gh or git failure on one parent only warns.
 */
export async function unblock(f: Factory): Promise<void> {
  const { tracking } = f.config.labels;
  const busy = new Set([...f.claimed, ...f.active].map((c) => `${c.repo}#${c.issue}`));
  for (const repo of f.config.repos) {
    let parents;
    try {
      parents = await f.github.issuesWithLabel(repo.github, tracking);
    } catch (err) {
      f.warn(`${repo.github}: couldn't list tracking issues, retrying next poll: ${(err as Error).message}`);
      continue;
    }
    for (const parent of parents) {
      if (busy.has(`${repo.github}#${parent.number}`) || conflicting(parent.labels, f.config).length) continue;
      if ((await mayActOn(f, repo.github, parent.number, tracking)) !== "yes") continue;
      try {
        const subs = await f.github.subIssues(repo.github, parent.number);
        if (subs.length && subs.every((s) => s.state === "CLOSED")) await closeParent(f, repo.github, repo.path, parent.number, subs);
        else await readySlices(f, repo.github, subs);
      } catch (err) {
        f.warn(`${repo.github}#${parent.number} unblocking failed, retrying next poll: ${(err as Error).message}`);
      }
    }
  }
}

/**
 * F8.1, F8.2: each open marked slice with no factory label whose blockers are all closed sub-issues
 * gets ready, if the factory or a collaborator with write access opened it (F9), and only once: a slice
 * that had ready before (its PR closed unmerged, or a human paused it) waits for a human to ready it.
 * Only sub-issues in the parent's own repo count, as slices and as blockers: a number means an issue
 * here, and GitHub lets a parent have sub-issues from other repos.
 */
async function readySlices(f: Factory, repo: string, subs: SubIssue[]): Promise<void> {
  const { ready } = f.config.labels;
  const factoryLabels = new Set(Object.values(f.config.labels));
  const local = subs.filter((s) => sameRepo(s.repo, repo));
  const closed = new Set(local.filter((s) => s.state === "CLOSED").map((s) => s.number));
  for (const s of local) {
    if (s.state !== "OPEN" || !s.body.includes(SLICE_MARKER) || s.labels.some((l) => factoryLabels.has(l))) continue;
    const blockers = blockersOf(s.body);
    // A blocker that isn't a sub-issue of this parent in this repo can't be read here, so it counts as open.
    if (!blockers.length || !blockers.every((b) => (b.repo === undefined || sameRepo(b.repo, repo)) && closed.has(b.number))) continue;
    // F9: the body is the build's brief, so only a slice the factory or a collaborator with write access opened gets ready.
    if (s.author === undefined || !(await trustedActor(f.github, repo, s.author))) {
      f.log(`${repo}#${s.number} not readied: opened by ${s.author ?? "an unknown account"}, who doesn't have write access`);
      continue;
    }
    if ((await f.github.labelActor(repo, s.number, ready, "removed")) !== null) continue;
    await f.github.setLabels(repo, s.number, [ready], []);
    // The events feed may not show the factory as the actor yet when the queue checks ready this poll.
    noteOwnLabel(f, repo, s.number, ready);
    f.log(`${repo}#${s.number} ready: ${blockers.map(label).join(", ")} closed`);
  }
}

/**
 * F8.3: removes the parent's worktree as cleanup.ts does (kept, with one marked comment, while it
 * holds unsaved work; the parent then stays open, so the next poll tries again), then closes it.
 */
async function closeParent(f: Factory, repo: string, clone: string, parent: number, subs: SubIssue[]): Promise<void> {
  const worktree = worktreePath(f.config, repo, parent);
  if (existsSync(worktree) && (await hasUnsavedWork(worktree))) {
    if (!(await f.github.hasCommentWithMarker(repo, parent, WORKTREE_KEPT_MARKER))) {
      await f.github.comment(repo, parent, [
        `Every sub-issue is closed, but the worktree \`${worktree}\` has uncommitted changes or commits not on any remote, so the factory kept it and left this issue open.`,
        "Push or discard that work and the factory removes the worktree and closes this issue on its next poll.",
        WORKTREE_KEPT_MARKER,
      ].join("\n\n"));
      f.log(`${repo}#${parent} worktree kept: ${worktree} has unsaved work`);
    }
    return;
  }
  await removeWorktree(clone, worktree);
  // Every sub-issue counts here, whatever its repo; one from another repo is named with its repo.
  const list = [...subs]
    .sort((a, b) => Number(!sameRepo(a.repo, repo)) - Number(!sameRepo(b.repo, repo)) || a.repo.localeCompare(b.repo) || a.number - b.number)
    .map((s) => `${sameRepo(s.repo, repo) ? "" : s.repo}#${s.number}`)
    .join(", ");
  await f.github.closeIssue(repo, parent, `Every sub-issue is closed (${list}), so the factory closed this issue and removed its worktree.`);
  f.log(`${repo}#${parent} closed: ${list} all closed`);
}
