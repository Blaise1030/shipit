// One poll is a fixed list of steps (finish, cleanup, claim, run). A later slice adds its step as
// one line in poll(), so parallel slices touch this file by a line each.
import { join } from "node:path";
import { cleanup } from "./cleanup.ts";
import { applySettings, configStamp, loadConfig, type FactoryConfig, type Models } from "./config.ts";
import type { GitHub, RepoCatalog } from "./github.ts";
import { claimOldest } from "./queue.ts";
import { resumeLeftovers } from "./resume.ts";
import { blockUnstartable, isReport, reportLine, settleUnexpected, settleUnfinished } from "./blocked.ts";
import { askCriteria, closeAnswered, notQuestionsOf, questionsOf } from "./questions.ts";
import { noteOwnLabel } from "./trust.ts";
import { unblock } from "./unblock.ts";
import { healthyOnly } from "./repoHealth.ts";
import { repoSlug, type Run, type RunRequest, type RunResult } from "./runner.ts";
import { approvalOf, onReport, promptFor, stageOf, type Gate, type Stage } from "./stages.ts";
import { awaitingComment, isRepoPr, revisePr, settleGates } from "./gates.ts";
import { writeStatus } from "./status.ts";
import { NotAWorktreeError } from "./worktree.ts";

export interface PollDeps {
  github: GitHub;
  /** The UI's repo list and adds (Repos tab); the poll never uses it. Absent where a test makes no such call. */
  catalog?: RepoCatalog;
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

/**
 * `stage`: the issue's stage when claimed, null for a ready issue. `gate`: the gate its run answers (stages.ts).
 * `invalid`: why the issue's models can't be used (F1.4c); it's blocked instead of run.
 */
export interface Claim { repo: string; clone: string; issue: number; stage: Stage | null; gate: Gate; models: Models; invalid?: string }
interface ActiveRun extends Claim { run: Run }

export interface Factory extends PollDeps {
  config: FactoryConfig;
  /** Claimed this poll, not yet started. */
  claimed: Claim[];
  active: ActiveRun[];
  /** The shipit.yml it was started with: the UI's Settings read and write it (part 3, F5). */
  configPath?: string;
  /** F2.8: whether a Terminal session is open in that issue's worktree; set by the Terminal. The poll doesn't claim or resume such an issue, and cleanup keeps its worktree. */
  held?: (repo: string, issue: number) => boolean;
  /** configStamp of shipit.yml when it was last read: a poll re-reads it only when this changes (F5.6). */
  configStamp?: string | null;
}

export function createFactory(config: FactoryConfig, deps: PollDeps): Factory {
  return { config, ...deps, claimed: [], active: [] };
}

export async function poll(f: Factory): Promise<void> {
  reloadSettings(f); // part 3, F5.4, F5.6: a changed shipit.yml's Settings fields apply from here
  await finish(f);
  await cleanup(f);
  const watching = await healthyOnly(f); // repo health: only watching repos are resumed or claimed
  await resumeLeftovers(f);
  await closeAnswered(watching); // F4.1: answered questions close, so their stage can run again
  await unblock(watching); // F8: waiting slices whose blockers closed get ready; finished tracking parents close
  await settleGates(watching); // F5.2, F6.3: a spec's approval moves it to plan; changes requested beat approved
  await claimOldest(watching);
  await run(f);
  await writeStatus(f); // ~/.shipit/status.json, for `shipit-factory status`
}

/** Each factory's restart-only fields it has logged, with the value it logged: each change is logged once. */
const restartLogged = new WeakMap<Factory, Map<string, string>>();

/**
 * F5.4, F5.6: when shipit.yml changed since it was last read, applies its Settings fields (runs going
 * keep theirs) and logs once each other field that changed, which needs a restart. An invalid file
 * changes nothing: each of its errors is logged, once per change of the file.
 */
function reloadSettings(f: Factory): void {
  if (f.configPath === undefined) return;
  const stamp = configStamp(f.configPath);
  if (stamp === f.configStamp) return;
  f.configStamp = stamp;
  const loaded = loadConfig(f.configPath);
  if (!loaded.ok) {
    for (const error of loaded.errors) f.warn(`${f.configPath}: ${error} (kept the running settings)`);
    return;
  }
  const { config, restart } = applySettings(f.config, loaded.config);
  f.config = config;
  const logged = restartLogged.get(f) ?? new Map<string, string>();
  restartLogged.set(f, logged);
  const now = new Map(restart.map((r) => [r.field, r.value]));
  for (const field of logged.keys()) if (!now.has(field)) logged.delete(field);
  for (const { field, value } of restart) {
    if (logged.get(field) === value) continue;
    logged.set(field, value);
    f.log(`${field} changed: restart to apply`);
  }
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

/**
 * Labels each ended run's issue by its result, and frees its slot. A gh failure on one run only warns:
 * that run stays active, so the next poll tries again, and the others are still finished.
 */
async function finish(f: Factory): Promise<void> {
  for (const a of [...f.active]) {
    // An already-settled result wins the race against the sentinel.
    const result: RunResult | typeof PENDING = await Promise.race([a.run.result, Promise.resolve(PENDING)]);
    if (result === PENDING) continue;
    try {
      await settle(f, a, result);
    } catch (err) {
      f.warn(`${a.repo}#${a.issue} couldn't be finished, retrying next poll: ${(err as Error).message}`);
      continue;
    }
    f.active.splice(f.active.indexOf(a), 1);
  }
}

/** What the factory writes for one ended run (the stage table, else blocked.ts). Throws on a gh failure. */
async function settle(f: Factory, a: ActiveRun, result: RunResult): Promise<void> {
  const relabel = onReport(a.stage, result, f.config, a.gate);
  // F5.1: the factory links the PR under its own name, and every Revise: line names it: only one in the issue's repo.
  if (relabel !== null && result.kind === "awaitingApproval" && !isRepoPr(a.repo, result.prUrl)) {
    return settleUnexpected(f, a, reportLine(result), `its PR isn't a pull request of ${a.repo}`);
  }
  // F3.4: QUESTIONS must name question sub-issues of the issue; else nothing holds the spec, and it would run every poll.
  if (relabel !== null && result.kind === "questions") {
    const strays = await notQuestionsOf(f, a, result.issues);
    if (strays.length) {
      const list = strays.map((n) => `#${n}`).join(", ");
      return settleUnexpected(f, a, reportLine(result), `${list} ${strays.length === 1 ? "isn't a question sub-issue" : "aren't question sub-issues"} of #${a.issue}`);
    }
  }
  if (relabel !== null) {
    // Rule 7: the question comes before the relabel, so a retry after a crash finds it.
    if (relabel.createQuestion !== undefined) await askCriteria(f, a.repo, a.issue, relabel.createQuestion);
    await f.github.setLabels(a.repo, a.issue, relabel.add, relabel.remove);
    // A stage label the factory added is one it acts on next (a request moved to spec).
    const stage = stageOf(relabel.add, f.config);
    if (stage !== null) noteOwnLabel(f, a.repo, a.issue, f.config.labels[stage]);
    // F5.1: after the relabel. Like blocked.ts's comments, one GitHub refuses (a locked issue) only
    // warns, so one issue can't hold its slot for good; a Revise: then names the PR of an earlier round's comment, or blocks.
    if (result.kind === "awaitingApproval") {
      try {
        await f.github.comment(a.repo, a.issue, awaitingComment(f, result));
      } catch (err) {
        f.warn(`${a.repo}#${a.issue} couldn't comment that its ${result.doc} awaits approval: ${(err as Error).message}`);
      }
    }
    f.log(`${a.repo}#${a.issue} ${isReport(result) ? reportLine(result) : result.kind}`);
  } else if (isReport(result) && result.kind !== "blocked") {
    await settleUnexpected(f, a, reportLine(result), "this stage doesn't expect that report");
  } else if (result.kind === "blocked" && a.stage !== null) {
    // F7.1: a stage's BLOCKED (a request's other than too big or criteria unclear) is blocked here
    // with a comment quoting it and saying to remove blocked to retry. A ready issue's BLOCKED
    // (stage null) falls through to settleUnfinished, which only frees it: buildkit commented.
    await settleUnexpected(f, a, reportLine(result), "the run is blocked");
  } else {
    await settleUnfinished(f, a, result);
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
      // F4.2, F2.3: a stage's run, claimed or resumed, names the closed questions that answer it.
      const answers = c.stage === null ? [] : (await questionsOf(f.github, c.repo, c.issue, f.config.labels)).answered;
      // F6.1: a revise run names the PR from the factory's latest awaiting comment; without one, it can't run.
      const revise = c.gate === "revise" ? await revisePr(f.github, c.repo, c.issue) : null;
      if (c.gate === "revise" && revise === null) {
        const why = `no awaiting-approval comment of the factory's on #${c.issue} names the PR to revise`;
        const fix = `Remove the \`${f.config.labels.awaitingApproval}\` and \`${f.config.labels.changesRequested}\` labels to draft it again`;
        if (await blockUnstartable(f, c, why, fix)) f.claimed.splice(f.claimed.indexOf(c), 1);
        continue;
      }
      const prompt = promptFor(c.stage, c.issue, { models: c.models, answers, approved: approvalOf(c.stage, c.gate), revise }, f.config);
      const run = f.startRun({ repo: c.repo, issue: c.issue, worktree, prompt }, f.config);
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
