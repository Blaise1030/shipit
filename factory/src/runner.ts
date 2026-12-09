// The only module that spawns claude. A run is `claude -p` with /buildkit in the issue's
// worktree; its stream-json output is logged in full and its final Report line read back.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { FactoryConfig, Models } from "./config.ts";
import { modelArgs } from "./models.ts";

// Spec § Approach: the line /shipkit gives a slice, then what a factory run needs to know.
export const ORCHESTRATOR_LINE =
  "You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human. " +
  "You are in an isolated worktree for this item. Use buildkit's State table to pick up any branch or PR that already exists; " +
  "otherwise create the item's branch here under the project's rules. A tool you need being refused is a blocker. " +
  "End with exactly one Report line.";

export interface RunRequest { repo: string; issue: number; worktree: string; models: Models }

// Spec § Approach. `failed` is any end without a DONE or BLOCKED report on an exit 0.
export type RunResult =
  | { kind: "done"; prUrl: string }
  | { kind: "blocked"; line: string }
  | { kind: "failed"; exitCode: number | null; tail: string[] }
  | { kind: "timedOut"; minutes: number };

export interface Run { result: Promise<RunResult>; logFile: string; stop(): void }

/** How long a timed-out run gets to end after SIGTERM before it is killed. */
const KILL_AFTER_MS = 5_000;

/** How long to keep reading a run's output after claude exits, if something else holds it open. */
const OUTPUT_GRACE_MS = 1_000;

/** Node fires a longer timer after 1 ms, so a longer runTimeoutMinutes waits this long (about 24 days). */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** owner/name → owner-name: one path segment per repo. */
export function repoSlug(repo: string): string {
  return repo.replaceAll("/", "-");
}

/** 2026-12-10T01:02:03.456Z → 20261210T010203Z */
function utcStamp(at: Date): string {
  return at.toISOString().replace(/\.\d+Z$/, "Z").replaceAll(/[-:]/g, "");
}

export function claudeArgs(req: RunRequest, cfg: FactoryConfig): string[] {
  const args = ["-p", `/buildkit #${req.issue}${modelArgs(req.models)}\n\n${ORCHESTRATOR_LINE}`, "--output-format", "stream-json", "--verbose"];
  args.push("--allowedTools", ...cfg.allowedTools);
  if (cfg.budgetUsd !== undefined) args.push("--max-budget-usd", String(cfg.budgetUsd));
  return args;
}

/** The text of the stream's last `result` event, or "" if there is none. */
function finalResult(stream: string): string {
  let text = "";
  for (const line of stream.split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as { type?: string; result?: unknown };
      if (event.type === "result" && typeof event.result === "string") text = event.result;
    } catch {
      // Not JSON (a stray line): it's in the log, but carries no result.
    }
  }
  return text;
}

export function toRunResult(stream: string, exitCode: number | null): RunResult {
  const text = finalResult(stream).trimEnd();
  const lines = text ? text.split("\n") : [];
  const last = lines.at(-1) ?? "";
  const done = /^DONE: PR (\S+?);?(?:\s|$)/.exec(last);
  if (exitCode === 0 && done) return { kind: "done", prUrl: done[1]! };
  if (exitCode === 0 && last.startsWith("BLOCKED:")) return { kind: "blocked", line: last };
  return { kind: "failed", exitCode, tail: lines.slice(-20) };
}

export function startRun(req: RunRequest, cfg: FactoryConfig): Run {
  const dir = join(cfg.logDir, repoSlug(req.repo));
  mkdirSync(dir, { recursive: true });
  const logFile = join(dir, `issue-${req.issue}-${utcStamp(new Date())}.jsonl`);
  const log = createWriteStream(logFile);
  const child = spawn("claude", claudeArgs(req, cfg), { cwd: req.worktree, stdio: ["ignore", "pipe", "inherit"] });

  let stream = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => { stream += chunk; });
  child.stdout.pipe(log);

  const exited = new Promise<number | null>((resolve) => {
    child.on("error", () => { log.end(); resolve(null); }); // claude missing or not executable
    child.on("close", (code) => resolve(code));
  });
  const logged = new Promise<void>((resolve) => log.on("close", () => resolve()));

  // F2.3: each run gets the full runTimeoutMinutes from its own start. SIGTERM first, then
  // SIGKILL if the run hasn't ended KILL_AFTER_MS later. A process claude started can outlive
  // it and hold stdout open, so once claude itself has exited, read what's left for
  // OUTPUT_GRACE_MS (none after a timeout), then stop waiting for more.
  let timedOut = false;
  let killer: NodeJS.Timeout | undefined;
  let grace: NodeJS.Timeout | undefined;
  const release = () => {
    child.stdout.unpipe(log);
    child.stdout.destroy();
    log.end();
  };
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
    killer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
  }, Math.min(cfg.runTimeoutMinutes * 60_000, MAX_TIMER_MS));
  child.once("exit", () => {
    clearTimeout(timer);
    clearTimeout(killer);
    grace = setTimeout(release, timedOut ? 0 : OUTPUT_GRACE_MS);
  });
  void exited.then(() => clearTimeout(grace));

  const result = Promise.all([exited, logged]).then(([code]): RunResult =>
    timedOut ? { kind: "timedOut", minutes: cfg.runTimeoutMinutes } : toRunResult(stream, code));

  return { result, logFile, stop: () => { child.kill("SIGTERM"); } };
}
