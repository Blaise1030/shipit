import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FactoryConfig } from "./config.ts";
import { startRun, toRunResult } from "./runner.ts";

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
    labels: { ready: "r", blocked: "b", building: "g", inReview: "i" },
    allowedTools: ["Read", "Bash(git:*)"],
    repos: [],
    ...over,
  });
  const request = () => ({ repo: "acme/widget", issue: 7, worktree, models: {} });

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

  it("runs claude -p in the worktree with /buildkit #<n>, the orchestrator line, the allowlist and the budget", async () => {
    await startRun(request(), config({ budgetUsd: 10 })).result;
    const call = JSON.parse(readFileSync(callFile(), "utf8")) as { argv: string[]; cwd: string };
    expect(call.cwd).toBe(worktree);
    expect(call.argv).toEqual([
      "-p", `/buildkit #7\n\n${SPEC_ORCHESTRATOR_LINE}`,
      "--output-format", "stream-json", "--verbose",
      "--allowedTools", "Read", "Bash(git:*)",
      "--max-budget-usd", "10",
    ]);

    // No budget set: no --max-budget-usd.
    await startRun(request(), config()).result;
    expect((JSON.parse(readFileSync(callFile(), "utf8")) as { argv: string[] }).argv).not.toContain("--max-budget-usd");
  });

  it("puts the run's models inside the prompt after /buildkit #<n>, not as claude flags", async () => {
    await startRun({ ...request(), models: { build: "haiku", review: "opus" } }, config({ models: { build: "ignored" } })).result;
    const { argv } = JSON.parse(readFileSync(callFile(), "utf8")) as { argv: string[] };
    expect(argv[0]).toBe("-p");
    expect(argv[1]).toBe(`/buildkit #7 --build-model haiku --review-model opus\n\n${SPEC_ORCHESTRATOR_LINE}`);
    expect(argv.slice(2)).toEqual(["--output-format", "stream-json", "--verbose", "--allowedTools", "Read", "Bash(git:*)"]);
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
});
