// Approvals and changes at a gate (intake spec F5, F6; rules 2 and 5). When a spec or plan run ends
// AWAITING_APPROVAL, the issue awaits the owner's gate with one marked comment linking the PR and the
// document. The owner adds approved (a spec then moves to plan with no run; a plan's approval runs it
// for tracking) or changes requested, which wins over approved and runs the stage again with a
// Revise: line. A gate counts only from a collaborator with write access (F9).
import type { GitHub } from "./github.ts";
import type { Factory } from "./poll.ts";
import type { RunResult } from "./runner.ts";
import { AWAITING_MARKER, conflicting, gateOf, stageOf, type Gate, type Stage } from "./stages.ts";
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

/** Whether `url` is a pull request of `repo`: the only PR a run's report or a Revise: line may name. GitHub names ignore case. */
export function isRepoPr(repo: string, url: string): boolean {
  const m = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d+$/.exec(url);
  return m !== null && m[1]!.toLowerCase() === repo.toLowerCase();
}

/**
 * F6.1: the feature's PR, from the latest awaiting comment the factory itself posted on `issue`, or
 * null when there is none. Anyone can comment, so a marked comment by someone else never names the PR;
 * nor does one naming a PR outside `repo`.
 */
export async function revisePr(gh: GitHub, repo: string, issue: number): Promise<string | null> {
  return (await awaitingRound(gh, repo, issue))?.prUrl ?? null;
}

/**
 * The current review round on `issue`: the PR its latest factory-posted awaiting comment names, as
 * revisePr reads it, and when that comment was posted (null if gh didn't say). Null with no such PR.
 */
export async function awaitingRound(gh: GitHub, repo: string, issue: number): Promise<{ prUrl: string; since: string | null } | null> {
  const me = (await gh.viewer()).toLowerCase();
  const own = (await gh.comments(repo, issue)).filter((c) => c.author?.toLowerCase() === me && c.body.includes(AWAITING_MARKER));
  const latest = own.at(-1);
  const url = PR_LINE.exec(latest?.body ?? "")?.[1];
  return url !== undefined && isRepoPr(repo, url) ? { prUrl: url, since: latest!.createdAt ?? null } : null;
}

/**
 * Rules 2 and 5 with F9: the gate a spec or plan runs for, counting only gate labels a collaborator (or
 * the factory) added. Changes requested from anyone else counts as absent, so it can't hold back a
 * collaborator's approval; an approval from anyone else leaves the document waiting. "unknown" when
 * GitHub can't answer (mayActOn warned). The untrusted-label comment is mayActOn's, once per issue.
 */
export async function trustedGate(f: Factory, repo: string, issue: number, stage: Stage | null, labels: string[]): Promise<Gate | "waiting" | "unknown"> {
  const { approved, changesRequested } = f.config.labels;
  let gate = gateOf(stage, labels, f.config);
  if (gate === "revise") {
    const may = await mayActOn(f, repo, issue, changesRequested);
    if (may !== "no") return may === "yes" ? "revise" : "unknown";
    gate = gateOf(stage, labels.filter((l) => l !== changesRequested), f.config);
  }
  if (gate === "approved") {
    const may = await mayActOn(f, repo, issue, approved);
    return may === "yes" ? "approved" : may === "no" ? "waiting" : "unknown";
  }
  return gate;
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
        let changes = i.labels.includes(changesRequested);
        if (changes) {
          const may = await mayActOn(f, repo.github, i.number, changesRequested);
          if (may === "unknown") continue;
          // F9.1: changes requested from a user without write access counts as absent.
          changes = may === "yes";
        }
        if (changes) {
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
