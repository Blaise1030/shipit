// One poll is a fixed list of steps (finish, claim, run). A later slice adds its step as
// one line in poll(), so parallel slices touch this file by a line each.
import { join } from "node:path";
import type { FactoryConfig, Models } from "./config.ts";
import type { GitHub } from "./github.ts";
import { resolveModels } from "./models.ts";
import { repoSlug, type Run, type RunRequest, type RunResult } from "./runner.ts";

export interface PollDeps {
  github: GitHub;
  startRun(req: RunRequest, cfg: FactoryConfig): Run;
  fetchDefaultTip(clone: string): Promise<string>;
  ensureWorktree(clone: string, path: string, commit: string): Promise<"created" | "reused">;
  /** Progress, to stdout. */
  log(line: string): void;
  /** Problems, to stderr. */
  warn(line: string): void;
}

interface Claim { repo: string; clone: string; issue: number; models: Models }
interface ActiveRun extends Claim { run: Run }

export interface Factory extends PollDeps {
  config: FactoryConfig;
  /** Claimed this poll, not yet started. */
  claimed: Claim[];
  active: ActiveRun[];
}

export function createFactory(config: FactoryConfig, deps: PollDeps): Factory {
  return { config, ...deps, claimed: [], active: [] };
}

export async function poll(f: Factory): Promise<void> {
  await finish(f);
  await claim(f);
  await run(f);
}

/** Waits for every active run to end, then finishes them: what a last poll leaves running. */
export async function drain(f: Factory): Promise<void> {
  await Promise.all(f.active.map((a) => a.run.result));
  await finish(f);
}

export function worktreePath(config: FactoryConfig, repo: string, issue: number): string {
  return join(config.worktreeRoot, repoSlug(repo), `issue-${issue}`);
}

const PENDING = Symbol("pending");

/** Labels each ended run's issue by its result, and frees its slot. */
async function finish(f: Factory): Promise<void> {
  const { building, inReview } = f.config.labels;
  for (const a of [...f.active]) {
    // An already-settled result wins the race against the sentinel.
    const result: RunResult | typeof PENDING = await Promise.race([a.run.result, Promise.resolve(PENDING)]);
    if (result === PENDING) continue;
    if (result.kind === "done") {
      // Relabel first: if gh fails, the run stays active and the next poll tries again.
      await f.github.setLabels(a.repo, a.issue, [inReview], [building]);
      f.log(`${a.repo}#${a.issue} done: ${result.prUrl}`);
    } else {
      f.warn(`${a.repo}#${a.issue} ended without DONE (exit ${result.exitCode}); log ${a.run.logFile}`);
    }
    f.active.splice(f.active.indexOf(a), 1);
  }
}

/** Takes ready issues into free slots: building on, ready and blocked off. */
async function claim(f: Factory): Promise<void> {
  const { ready, blocked, building } = f.config.labels;
  for (const repo of f.config.repos) {
    for (const issue of await f.github.issuesWithLabel(repo.github, ready)) {
      if (f.active.length + f.claimed.length >= f.config.concurrency) return;
      await f.github.setLabels(repo.github, issue.number, [building], [ready, blocked]);
      f.claimed.push({ repo: repo.github, clone: repo.path, issue: issue.number, models: resolveModels(issue.body, repo.models, f.config.models) });
      f.log(`${repo.github}#${issue.number} claimed`);
    }
  }
}

/**
 * Starts a run for each claimed issue in its worktree, made from origin's tip as fetched now.
 * One that can't start stays claimed for the next poll; the others still start.
 */
async function run(f: Factory): Promise<void> {
  const tips = new Map<string, string>();
  for (const c of [...f.claimed]) {
    try {
      let tip = tips.get(c.clone);
      if (tip === undefined) tips.set(c.clone, (tip = await f.fetchDefaultTip(c.clone)));
      const worktree = worktreePath(f.config, c.repo, c.issue);
      await f.ensureWorktree(c.clone, worktree, tip);
      const run = f.startRun({ repo: c.repo, issue: c.issue, worktree, models: c.models }, f.config);
      f.claimed.splice(f.claimed.indexOf(c), 1);
      f.active.push({ ...c, run });
      f.log(`${c.repo}#${c.issue} running in ${worktree}; log ${run.logFile}`);
    } catch (err) {
      f.warn(`${c.repo}#${c.issue} couldn't start, retrying next poll: ${(err as Error).message}`);
    }
  }
}

export function startupReport(config: FactoryConfig): string {
  const { ready, blocked, building, inReview } = config.labels;
  return [
    ...config.repos.map((r) => `${r.github}  watching`),
    `Labels: ready ${ready} · blocked ${blocked} · building ${building} · in review ${inReview}`,
    `Concurrency: ${config.concurrency}`,
    `Poll interval: ${config.pollIntervalSeconds}s`,
  ].join("\n");
}

/** Polls every pollIntervalSeconds; with maxPolls, stops after that many and lets the runs end. */
export async function runLoop(f: Factory, opts: { maxPolls?: number; sleep(ms: number): Promise<void> }): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      await poll(f);
    } catch (err) {
      f.warn(`poll failed: ${(err as Error).message}`);
    }
    if (opts.maxPolls !== undefined && n >= opts.maxPolls) break;
    await opts.sleep(f.config.pollIntervalSeconds * 1000);
  }
  try {
    await drain(f);
  } catch (err) {
    f.warn(`last poll failed: ${(err as Error).message}`);
  }
}
