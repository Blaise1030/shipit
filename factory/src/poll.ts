// One poll is a fixed list of steps (finish, cleanup, claim, run). A later slice adds its step as
// one line in poll(), so parallel slices touch this file by a line each.
import { join } from "node:path";
import { cleanup } from "./cleanup.ts";
import type { FactoryConfig, Models } from "./config.ts";
import type { GitHub } from "./github.ts";
import { claimOldest } from "./queue.ts";
import { resumeLeftovers } from "./resume.ts";
import { blockUnstartable, settleUnfinished } from "./blocked.ts";
import { healthyOnly } from "./repoHealth.ts";
import { repoSlug, type Run, type RunRequest, type RunResult } from "./runner.ts";
import { onReport, promptFor, type Stage } from "./stages.ts";
import { writeStatus } from "./status.ts";
import { NotAWorktreeError } from "./worktree.ts";

export interface PollDeps {
  github: GitHub;
  startRun(req: RunRequest, cfg: FactoryConfig): Run;
  fetchDefaultTip(clone: string): Promise<string>;
  /** A file's text at `commit` in `clone`, or null when it isn't there. */
  readAtCommit(clone: string, commit: string, path: string): Promise<string | null>;
  ensureWorktree(clone: string, path: string, commit: string): Promise<"created" | "reused">;
  /** Progress, to stdout. */
  log(line: string): void;
  /** Problems, to stderr. */
  warn(line: string): void;
}

/** `stage`: the issue's stage when claimed, null for a ready issue. `invalid`: why the issue's models can't be used (F1.4c); it's blocked instead of run. */
interface Claim { repo: string; clone: string; issue: number; stage: Stage | null; models: Models; invalid?: string }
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
  await cleanup(f);
  const watching = await healthyOnly(f); // repo health: only watching repos are resumed or claimed
  await resumeLeftovers(f);
  await claimOldest(watching);
  await run(f);
  await writeStatus(f); // ~/.shipit/status.json, for `shipit-factory status`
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
  for (const a of [...f.active]) {
    // An already-settled result wins the race against the sentinel.
    const result: RunResult | typeof PENDING = await Promise.race([a.run.result, Promise.resolve(PENDING)]);
    if (result === PENDING) continue;
    const relabel = onReport(a.stage, result, f.config);
    if (relabel !== null) {
      // Relabel first: if gh fails, the run stays active and the next poll tries again.
      await f.github.setLabels(a.repo, a.issue, relabel.add, relabel.remove);
      const what = result.kind === "done" ? `done: ${result.prUrl}` : result.kind === "blocked" ? `blocked: ${result.line}` : result.kind;
      f.log(`${a.repo}#${a.issue} ${what}`);
    } else if (result.kind !== "done") {
      await settleUnfinished(f, a, result);
    }
    f.active.splice(f.active.indexOf(a), 1);
  }
}

/**
 * Starts a run for each claimed issue in its worktree, made from origin's tip as fetched now.
 * One that can't start stays claimed for the next poll; the others still start.
 */
async function run(f: Factory): Promise<void> {
  const tips = new Map<string, string>();
  for (const c of [...f.claimed]) {
    // An invalid model name never reaches a prompt; the owner fixes the issue and readies it again.
    if (c.invalid !== undefined) {
      if (await blockUnstartable(f, c, c.invalid, "Fix the Models line")) f.claimed.splice(f.claimed.indexOf(c), 1);
      continue;
    }
    try {
      let tip = tips.get(c.clone);
      if (tip === undefined) tips.set(c.clone, (tip = await f.fetchDefaultTip(c.clone)));
      const worktree = worktreePath(f.config, c.repo, c.issue);
      await f.ensureWorktree(c.clone, worktree, tip);
      const run = f.startRun({ repo: c.repo, issue: c.issue, worktree, prompt: promptFor(c.stage, c.issue, { models: c.models }) }, f.config);
      f.claimed.splice(f.claimed.indexOf(c), 1);
      f.active.push({ ...c, run });
      f.log(`${c.repo}#${c.issue} running in ${worktree}; log ${run.logFile}`);
    } catch (err) {
      // A path holding something else won't fix itself: block the issue instead of retrying.
      if (err instanceof NotAWorktreeError && await blockUnstartable(f, c, err.message, "Move it out of the way")) {
        f.claimed.splice(f.claimed.indexOf(c), 1);
        continue;
      }
      f.warn(`${c.repo}#${c.issue} couldn't start, retrying next poll: ${(err as Error).message}`);
    }
  }
}

/** `states`: each repo's health from checkRepos; a repo without one shows as watching. */
export function startupReport(config: FactoryConfig, states?: Map<string, string>): string {
  const { ready, blocked, building, inReview } = config.labels;
  return [
    ...config.repos.map((r) => `${r.github}  ${states?.get(r.github) ?? "watching"}`),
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
