// Cleanup: once an in-review issue's PR is merged or closed, its worktree goes, unless it
// holds work that exists nowhere else (spec F4).
import type { Factory } from "./poll.ts";
import { worktreePath } from "./poll.ts";
import { noteLabelled } from "./settings.ts";
import { hasUnsavedWork, removeWorktree } from "./worktree.ts";
import { existsSync } from "node:fs";

export const WORKTREE_KEPT_MARKER = "<!-- shipit-factory:worktree-kept -->";

type Busy = { repo: string; issue: number }[];
type CleanupFactory = Pick<Factory, "config" | "github" | "log" | "warn" | "held"> & { claimed: Busy; active: Busy };

/** Every watched repo's in-review issues, open or closed (a merged PR closes its issue). */
export async function cleanup(f: CleanupFactory): Promise<void> {
  for (const repo of f.config.repos) {
    const inReview = await f.github.issuesWithLabel(repo.github, f.config.labels.inReview, "all");
    noteLabelled(f, repo.github, "inReview", inReview.length > 0); // part 3, F5.5: Settings can't move this repo
    for (const issue of inReview) {
      // Ready again (say after a kept worktree): a new run works in that worktree, and the old PR still reads done.
      if ([...f.claimed, ...f.active].some((c) => c.repo === repo.github && c.issue === issue.number)) continue;
      if (f.held?.(repo.github, issue.number)) continue; // F2.8: a Terminal session is open in its worktree; stays in review, so a later poll removes it
      try {
        await cleanupIssue(f, repo.github, repo.path, issue.number);
      } catch (err) {
        f.warn(`${repo.github}#${issue.number} cleanup failed, retrying next poll: ${(err as Error).message}`);
      }
    }
  }
}

async function cleanupIssue(f: CleanupFactory, repo: string, clone: string, issue: number): Promise<void> {
  const pr = await f.github.linkedPr(repo, issue);
  if (pr === null || pr.state === "OPEN") return;
  const worktree = worktreePath(f.config, repo, issue);
  if (existsSync(worktree) && (await hasUnsavedWork(worktree))) {
    // Stays in review, so the next poll removes it once the work is saved or gone.
    if (!(await f.github.hasCommentWithMarker(repo, issue, WORKTREE_KEPT_MARKER))) {
      await f.github.comment(repo, issue, keptComment(worktree));
      f.log(`${repo}#${issue} worktree kept: ${worktree} has unsaved work`);
    }
    return;
  }
  await removeWorktree(clone, worktree);
  if (pr.state === "CLOSED") {
    await f.github.comment(repo, issue, `PR closed without merge; worktree removed. Add ${f.config.labels.ready} to try again.`);
  }
  await f.github.setLabels(repo, issue, [], [f.config.labels.inReview]);
  f.log(`${repo}#${issue} PR ${pr.state.toLowerCase()}: worktree removed`);
}

function keptComment(worktree: string): string {
  return [
    `PR is done, but the worktree \`${worktree}\` has uncommitted changes or commits not on any remote, so the factory kept it.`,
    "Push or discard that work and the factory removes the worktree on its next poll, or remove it yourself.",
    WORKTREE_KEPT_MARKER,
  ].join("\n\n");
}
