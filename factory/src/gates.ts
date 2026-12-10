// Approvals and changes at a gate (intake spec F5, F6; rules 2 and 5). When a spec or plan run ends
// AWAITING_APPROVAL, the issue awaits the owner's gate with one marked comment linking the PR and the
// document. The owner adds approved (a spec then moves to plan with no run; a plan's approval runs it
// for tracking) or changes requested, which wins over approved and runs the stage again with a
// Revise: line. A gate counts only from a collaborator with write access (F9).
import type { GitHub } from "./github.ts";
import type { Factory } from "./poll.ts";
import type { RunResult } from "./runner.ts";
import { AWAITING_MARKER, conflicting, stageOf } from "./stages.ts";
import { mayActOn, noteOwnLabel } from "./trust.ts";

type Awaiting = Extract<RunResult, { kind: "awaitingApproval" }>;

/** The comment that says a document awaits approval (F5.1). `prUrl` stays on its own `- PR:` line: revisePr reads it back. */
export function awaitingComment(f: Factory, result: Awaiting): string {
  const { approved, changesRequested } = f.config.labels;
  return [
    AWAITING_MARKER,
    `The ${result.doc} is ready for your approval.`,
    "",
    `- Document: \`${result.path}\``,
    `- PR: ${result.prUrl}`,
    "",
    `To approve it, add the \`${approved}\` label. To change it, comment what to change here or on the PR, then add the \`${changesRequested}\` label.`,
  ].join("\n");
}

const PR_LINE = /^- PR: (https:\/\/\S+)$/m;

/**
 * F6.1: the feature's PR, from the latest awaiting comment the factory itself posted on `issue`, or
 * null when there is none. Anyone can comment, so a marked comment by someone else never names the PR.
 */
export async function revisePr(gh: GitHub, repo: string, issue: number): Promise<string | null> {
  const me = (await gh.viewer()).toLowerCase();
  const own = (await gh.comments(repo, issue)).filter((c) => c.author?.toLowerCase() === me && c.body.includes(AWAITING_MARKER));
  return PR_LINE.exec(own.at(-1)?.body ?? "")?.[1] ?? null;
}

/**
 * A poll step, before the claim, needing no slot: on each issue awaiting approval that no run holds,
 * changes requested wins over approved, so approved is removed (F6.3, rule 5); a spec's approval moves
 * it to plan, with no run (F5.2). The claim then runs a revise or an approved plan. A gate from a user
 * without write access is ignored (with the untrusted-label comment once); a failure only warns.
 */
export async function settleGates(f: Factory): Promise<void> {
  const { awaitingApproval, approved, changesRequested, building, blocked, spec, plan } = f.config.labels;
  const taken = new Set([...f.claimed, ...f.active].map((c) => `${c.repo}#${c.issue}`));
  for (const repo of f.config.repos) {
    let waiting;
    try {
      waiting = await f.github.issuesWithLabel(repo.github, awaitingApproval);
    } catch (err) {
      f.warn(`${repo.github}: couldn't list issues awaiting approval, retrying next poll: ${(err as Error).message}`);
      continue;
    }
    for (const i of waiting) {
      if (taken.has(`${repo.github}#${i.number}`) || i.labels.includes(building) || i.labels.includes(blocked)) continue;
      if (conflicting(i.labels, f.config).length || !i.labels.includes(approved)) continue;
      const stage = stageOf(i.labels, f.config);
      try {
        if (i.labels.includes(changesRequested)) {
          if ((await mayActOn(f, repo.github, i.number, changesRequested)) !== "yes") continue;
          await f.github.setLabels(repo.github, i.number, [], [approved]);
          f.log(`${repo.github}#${i.number} changes requested: ${approved} removed`);
        } else if (stage === "spec") {
          if ((await mayActOn(f, repo.github, i.number, approved)) !== "yes") continue;
          await f.github.setLabels(repo.github, i.number, [plan], [spec, awaitingApproval, approved]);
          noteOwnLabel(f, repo.github, i.number, plan);
          f.log(`${repo.github}#${i.number} spec approved: moved to ${plan}`);
        }
      } catch (err) {
        f.warn(`${repo.github}#${i.number} couldn't be relabelled for its gate, retrying next poll: ${(err as Error).message}`);
      }
    }
  }
}
