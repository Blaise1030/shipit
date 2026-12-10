import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import { ORCHESTRATOR_LINE, startRun, toRunResult } from "./runner.ts";

// A zone far from UTC, so a log name stamped in local time can't pass.
process.env.TZ = "Asia/Kolkata";

// Spec § Approach, "Orchestrator line", copied literally.
const SPEC_ORCHESTRATOR_LINE =
  "You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human. " +
  "You are in an isolated worktree for this item. Use buildkit's State table to pick up any branch or PR that already exists; " +
  "otherwise create the item's branch here under the project's rules. A tool you need being refused is a blocker. " +
  "End with exactly one Report line.";

const STREAM = [
  { type: "system", subtype: "init" },
  { type: "assistant", message: { content: [{ type: "text", text: "working" }] } },
  { type: "result", subtype: "success", result: "Built it.\nDONE: PR https://github.com/acme/widget/pull/8; e2e x; review passes 1" },
].map((e) => JSON.stringify(e) + "\n").join("");

describe("startRun", () => {
  let root: string, worktree: string, savedPath: string | undefined;
  const callFile = () => join(root, "claude-call.json");
  const config = (over: Partial<FactoryConfig> = {}): FactoryConfig => ({
    pollIntervalSeconds: 60,
    concurrency: 1,
    runTimeoutMinutes: 90,
    worktreeRoot: join(root, "worktrees"),
    logDir: join(root, "logs"),
    models: {},
    labels: { ...DEFAULT_LABELS, ready: "r", blocked: "b", building: "g", inReview: "i" },
    allowedTools: ["Read", "Bash(git:*)"],
    ui: { port: 0 },
    repos: [],
    ...over,
  });
  const request = () => ({ repo: "acme/widget", issue: 7, worktree, prompt: "/buildkit #7 --build-model haiku\n\nThe rest of the prompt." });

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "factory-runner-")));
    worktree = join(root, "wt");
    mkdirSync(worktree);
    const bin = join(root, "bin");
    mkdirSync(bin);
    // A fake claude that records how it was called and prints a fixed stream.
    writeFileSync(join(bin, "claude"), `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(callFile())}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));
process.stdout.write(${JSON.stringify(STREAM)});
`);
    chmodSync(join(bin, "claude"), 0o755);
    savedPath = process.env.PATH;
    process.env.PATH = `${bin}${delimiter}${savedPath ?? ""}`;
  });
  afterEach(() => {
    process.env.PATH = savedPath;
    rmSync(root, { recursive: true, force: true });
  });

  it("runs claude -p in the worktree with the request's prompt as given, the allowlist and the budget", async () => {
    await startRun(request(), config({ budgetUsd: 10, models: { build: "ignored" } })).result;
    const call = JSON.parse(readFileSync(callFile(), "utf8")) as { argv: string[]; cwd: string };
    expect(call.cwd).toBe(worktree);
    // Models ride inside the prompt (stages.ts), never as claude flags.
    expect(call.argv).toEqual([
      "-p", "/buildkit #7 --build-model haiku\n\nThe rest of the prompt.",
      "--output-format", "stream-json", "--verbose",
      "--allowedTools", "Read", "Bash(git:*)",
      "--max-budget-usd", "10",
    ]);

    // No budget set: no --max-budget-usd.
    await startRun(request(), config()).result;
    expect((JSON.parse(readFileSync(callFile(), "utf8")) as { argv: string[] }).argv).not.toContain("--max-budget-usd");
  });

  it("keeps the orchestrator line as the spec words it", () => {
    expect(ORCHESTRATOR_LINE).toBe(SPEC_ORCHESTRATOR_LINE);
  });

  it("writes the full stream to <logDir>/<owner>-<repo>/issue-<n>-<UTC timestamp>.jsonl", async () => {
    const before = new Date();
    const run = startRun(request(), config());
    await run.result;
    const dir = join(root, "logs", "acme-widget");
    expect(readdirSync(dir)).toEqual([run.logFile.slice(dir.length + 1)]);
    const stamp = /^issue-7-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.jsonl$/.exec(run.logFile.slice(dir.length + 1));
    expect(stamp).not.toBeNull();
    const [, y, mo, d, h, mi, s] = stamp!.map(Number);
    expect(Math.abs(Date.UTC(y!, mo! - 1, d!, h!, mi!, s!) - before.getTime())).toBeLessThan(5_000);
    expect(readFileSync(run.logFile, "utf8")).toBe(STREAM);
  });

  it("reads DONE: PR <url> off the last line of the final result", async () => {
    expect(await startRun(request(), config()).result).toEqual({ kind: "done", prUrl: "https://github.com/acme/widget/pull/8" });
    const line = (e: object) => JSON.stringify(e) + "\n";
    // DONE not on the last line, or only in an assistant message, is not a DONE result.
    const notLast = line({ type: "result", result: "DONE: PR https://x/pull/1\nthen something else" });
    expect(toRunResult(notLast, 0).kind).not.toBe("done");
    const onlyAssistant = line({ type: "assistant", message: { content: [{ type: "text", text: "DONE: PR https://x/pull/1" }] } }) + line({ type: "result", result: "stopped" });
    expect(toRunResult(onlyAssistant, 0).kind).not.toBe("done");
  });

  it("F2.1: reads a last line starting BLOCKED: as blocked, keeping the line", () => {
    const line = (e: object) => JSON.stringify(e) + "\n";
    const stream = line({ type: "result", result: "Couldn't.\nBLOCKED: too big, 2 outcomes; run /shipkit #7\n" });
    expect(toRunResult(stream, 0)).toEqual({ kind: "blocked", line: "BLOCKED: too big, 2 outcomes; run /shipkit #7" });
    // BLOCKED anywhere but the last line is not a report.
    expect(toRunResult(line({ type: "result", result: "BLOCKED: x\nthen more" }), 0).kind).toBe("failed");
    // Only a line that starts with BLOCKED: is the report.
    expect(toRunResult(line({ type: "result", result: "Not BLOCKED: x" }), 0).kind).toBe("failed");
    expect(toRunResult(line({ type: "result", result: "  BLOCKED: x" }), 0).kind).toBe("failed");
  });

  it("F3.4: reads a last line QUESTIONS: #a, #b as questions, naming the issue numbers", () => {
    const line = (e: object) => JSON.stringify(e) + "\n";
    expect(toRunResult(line({ type: "result", result: "Opened two.\nQUESTIONS: #8, #9\n" }), 0)).toEqual({ kind: "questions", issues: [8, 9] });
    expect(toRunResult(line({ type: "result", result: "QUESTIONS: #12" }), 0)).toEqual({ kind: "questions", issues: [12] });
    // Not a question list, or a failed exit: not a report.
    expect(toRunResult(line({ type: "result", result: "QUESTIONS: none" }), 0).kind).toBe("failed");
    expect(toRunResult(line({ type: "result", result: "QUESTIONS: #8, foo" }), 0).kind).toBe("failed");
    expect(toRunResult(line({ type: "result", result: "QUESTIONS: #8,#9" }), 0)).toEqual({ kind: "questions", issues: [8, 9] });
    expect(toRunResult(line({ type: "result", result: "QUESTIONS: #8" }), 1).kind).toBe("failed");
  });

  it("F5.1: reads a last line AWAITING_APPROVAL: <spec|plan> <path>; PR <url> as awaiting approval", () => {
    const line = (e: object) => JSON.stringify(e) + "\n";
    expect(toRunResult(line({ type: "result", result: "Drafted.\nAWAITING_APPROVAL: spec docs/specs/x.md; PR https://github.com/acme/widget/pull/20\n" }), 0))
      .toEqual({ kind: "awaitingApproval", doc: "spec", path: "docs/specs/x.md", prUrl: "https://github.com/acme/widget/pull/20" });
    expect(toRunResult(line({ type: "result", result: "AWAITING_APPROVAL: plan docs/plans/y.md; PR https://github.com/acme/widget/pull/3" }), 0))
      .toEqual({ kind: "awaitingApproval", doc: "plan", path: "docs/plans/y.md", prUrl: "https://github.com/acme/widget/pull/3" });
    // Another document, no PR, or a failed exit: not a report.
    for (const text of ["AWAITING_APPROVAL: code src/x.ts; PR https://github.com/acme/widget/pull/3", "AWAITING_APPROVAL: spec docs/specs/x.md", "AWAITING_APPROVAL: spec; PR https://github.com/acme/widget/pull/3", "AWAITING_APPROVAL: spec x.md; PR #20", "AWAITING_APPROVAL: spec x.md; PR http://github.com/acme/widget/pull/3", "AWAITING_APPROVAL: spec x.md; PR https://evil.example/acme/widget/pull/3", "AWAITING_APPROVAL: spec x.md; PR https://github.com/acme/widget/issues/3"]) {
      expect(toRunResult(line({ type: "result", result: text }), 0).kind, text).toBe("failed");
    }
    expect(toRunResult(line({ type: "result", result: "AWAITING_APPROVAL: spec a.md; PR https://github.com/acme/widget/pull/3" }), 1).kind).toBe("failed");
  });

  it("F5.5: reads a last line TRACKED: #a, #b, … as tracked, naming the issue numbers", () => {
    const line = (e: object) => JSON.stringify(e) + "\n";
    expect(toRunResult(line({ type: "result", result: "Tracked.\nTRACKED: #21, #22, #23" }), 0)).toEqual({ kind: "tracked", issues: [21, 22, 23] });
    expect(toRunResult(line({ type: "result", result: "TRACKED: #21" }), 0)).toEqual({ kind: "tracked", issues: [21] });
    expect(toRunResult(line({ type: "result", result: "TRACKED: none" }), 0).kind).toBe("failed");
    expect(toRunResult(line({ type: "result", result: "TRACKED: #21" }), 1).kind).toBe("failed");
  });

  it("F2.2: a non-zero exit, or no DONE/BLOCKED last line (a budget stop too), fails with the exit code and the last 20 lines", () => {
    const line = (e: object) => JSON.stringify(e) + "\n";
    const text = Array.from({ length: 25 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(toRunResult(line({ type: "result", result: text }), 0)).toEqual({
      kind: "failed", exitCode: 0, tail: Array.from({ length: 20 }, (_, i) => `line ${i + 6}`),
    });
    // A report line with a non-zero exit is still a failure.
    expect(toRunResult(line({ type: "result", result: "BLOCKED: x" }), 1)).toEqual({ kind: "failed", exitCode: 1, tail: ["BLOCKED: x"] });
    expect(toRunResult(line({ type: "result", result: "DONE: PR https://x/pull/1" }), 2).kind).toBe("failed");
    // A budget stop: the result event carries no text at all.
    expect(toRunResult(line({ type: "result", subtype: "error_max_budget_usd", is_error: true }), 1)).toEqual({ kind: "failed", exitCode: 1, tail: [] });
  });

  /** Replaces the fake claude with one that writes its pid, then outlives any test timeout. */
  const hangingClaude = (opts: { ignoreTerm?: boolean } = {}) => {
    writeFileSync(join(root, "bin", "claude"), `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(join(root, "pid"))}, String(process.pid));
${opts.ignoreTerm ? 'process.on("SIGTERM", () => {});' : ""}
process.stdout.write(JSON.stringify({ type: "system", subtype: "init" }) + "\\n");
setTimeout(() => {}, 60_000);
`);
  };
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  it("F2.3: stops a run that outlives runTimeoutMinutes, and gives each run (a resumed one too) the full timeout", async () => {
    hangingClaude();
    for (const attempt of [1, 2]) {
      const started = Date.now();
      const result = await startRun(request(), config({ runTimeoutMinutes: 0.02 })).result;
      const elapsed = Date.now() - started;
      expect(result, `run ${attempt}`).toEqual({ kind: "timedOut", minutes: 0.02 });
      expect(elapsed, `run ${attempt}`).toBeGreaterThanOrEqual(1_150);
      expect(elapsed, `run ${attempt}`).toBeLessThan(5_000);
      expect(alive(Number(readFileSync(join(root, "pid"), "utf8"))), `run ${attempt}`).toBe(false);
    }
  });

  it("F2.3: kills a timed-out run that ignores SIGTERM", async () => {
    hangingClaude({ ignoreTerm: true });
    const result = await startRun(request(), config({ runTimeoutMinutes: 0.02 })).result;
    expect(result).toEqual({ kind: "timedOut", minutes: 0.02 });
    expect(alive(Number(readFileSync(join(root, "pid"), "utf8")))).toBe(false);
  }, 15_000);

  it("F2.3: ends a timed-out run even when a process it started still holds its output open", async () => {
    // claude's tools run as its children; one left behind keeps stdout's pipe open after claude dies.
    writeFileSync(join(root, "bin", "claude"), `#!/usr/bin/env node
const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: ["ignore", "inherit", "inherit"] });
require("node:fs").writeFileSync(${JSON.stringify(join(root, "pid"))}, String(child.pid));
setTimeout(() => {}, 60_000);
`);
    const started = Date.now();
    const result = await startRun(request(), config({ runTimeoutMinutes: 0.02 })).result;
    expect(result).toEqual({ kind: "timedOut", minutes: 0.02 });
    expect(Date.now() - started).toBeLessThan(5_000);
    process.kill(Number(readFileSync(join(root, "pid"), "utf8")), "SIGKILL");
  }, 15_000);

  it("reads the report of a run whose claude exited but left a process holding its output open, without waiting for the timeout", async () => {
    writeFileSync(join(root, "bin", "claude"), `#!/usr/bin/env node
const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: ["ignore", "inherit", "inherit"], detached: true });
require("node:fs").writeFileSync(${JSON.stringify(join(root, "pid"))}, String(child.pid));
child.unref();
process.stdout.write(${JSON.stringify(STREAM)});
`);
    const started = Date.now();
    const result = await startRun(request(), config({ runTimeoutMinutes: 0.2 })).result;
    expect(result).toEqual({ kind: "done", prUrl: "https://github.com/acme/widget/pull/8" });
    expect(Date.now() - started).toBeLessThan(6_000);
    process.kill(Number(readFileSync(join(root, "pid"), "utf8")), "SIGKILL");
  }, 20_000);

  it("F2.3: a runTimeoutMinutes too large for a timer doesn't stop runs at once", async () => {
    writeFileSync(join(root, "bin", "claude"), `#!/usr/bin/env node
setTimeout(() => process.stdout.write(${JSON.stringify(STREAM)}), 300);
`);
    expect(await startRun(request(), config({ runTimeoutMinutes: 100_000 })).result).toEqual({ kind: "done", prUrl: "https://github.com/acme/widget/pull/8" });
  });
});
