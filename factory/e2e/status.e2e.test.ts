import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const DONE = "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only";

/** Waits until `check` is true, polling every 50 ms; fails after `ms`. */
async function until(what: string, check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** The lines under `heading` in one repo's block of `status` output, up to the next heading or blank line. */
function section(out: string, heading: string): string[] {
  const lines = out.split("\n");
  const at = lines.findIndex((l) => l.trim().startsWith(`${heading}:`));
  if (at < 0) return [];
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => !/^\s{4,}\S/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).map((l) => l.trim());
}

describe("shipit-factory status shows what a running factory is doing", () => {
  let h: Harness;
  beforeEach(() => {
    h = createHarness();
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `pollIntervalSeconds: 0.2\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  });
  afterEach(() => h.cleanup());

  it("lists running, queued, blocked and in-review issues; a second start refuses; once stopped, status says not running", async () => {
    h.setIssues([
      { repo: "acme/widget", number: 1, title: "Build me first", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:ready"] },
      { repo: "acme/widget", number: 2, title: "Wait your turn", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:ready"] },
      { repo: "acme/widget", number: 3, title: "Stuck on a question", labels: ["factory:blocked"] },
      { repo: "acme/widget", number: 4, title: "Waiting for merge", labels: ["factory:in-review"] },
    ]);
    const release = join(h.root, "release-1");
    h.setClaude({ result: DONE, holdUntil: release }, 1);
    h.setClaude({ result: DONE });
    const statusFile = join(h.home, ".shipit", "status.json");

    const factory = h.start(["start", "--max-polls", "8"], { timeoutMs: 30_000 });
    try {
      await until("the first run and a status written after it", () =>
        h.calls("claude").length === 1 && existsSync(statusFile) && readFileSync(statusFile, "utf8").includes('"running":[{'));

      const status = h.run(["status"]);
      expect(status.stderr).toBe("");
      expect(status.code).toBe(0);
      expect(status.stdout).toMatch(/^acme\/widget {2}watching$/m);
      const running = section(status.stdout, "Running");
      expect(running).toHaveLength(1);
      expect(running[0]).toMatch(/^#1 Build me first \(\d+s\), log .*\/logs\/acme-widget\/issue-1-\d{8}T\d{6}Z\.jsonl$/);
      expect(section(status.stdout, "Queued")).toEqual(["#2 Wait your turn"]);
      expect(section(status.stdout, "Blocked")).toEqual(["#3 Stuck on a question"]);
      expect(section(status.stdout, "In review")).toEqual(["#4 Waiting for merge"]);

      // A second factory refuses before it checks a repo or claims anything. With its own slot
      // free it would claim #2, the only ready issue; the first factory's one slot is taken.
      const firstPid = (JSON.parse(readFileSync(statusFile, "utf8")) as { pid: number }).pid;
      const second = h.run(["start", "--max-polls", "1"]);
      expect(second.code).not.toBe(0);
      expect(second.stderr).toMatch(/already running/);
      expect(second.stdout).toBe("");
      expect(h.calls("claude")).toHaveLength(1);
      // The refused start leaves the running factory's status in place.
      expect((JSON.parse(readFileSync(statusFile, "utf8")) as { pid: number }).pid).toBe(firstPid);
      expect(section(h.run(["status"]).stdout, "Running")).toHaveLength(1);
      expect(h.issues().find((i) => i.number === 2)!.labels).toEqual(["factory:ready"]);
    } finally {
      writeFileSync(release, "");
    }
    const out = await factory;
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);

    const after = h.run(["status"]);
    expect(after.code).not.toBe(0);
    expect(after.stdout).toBe("");
    expect(after.stderr).toMatch(/isn't running/);

    // A factory that died without cleaning up leaves its file behind, holding a dead pid.
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;
    writeFileSync(statusFile, JSON.stringify({ pid: Number(dead), startedAt: "2026-12-10T00:00:00.000Z", lastPollAt: null, repos: [] }));
    const crashed = h.run(["status"]);
    expect(crashed.code).not.toBe(0);
    expect(crashed.stdout).toBe("");
    expect(crashed.stderr).toMatch(/isn't running/);
  }, 40_000);

  // Ctrl-C (SIGINT) is how a factory in a terminal is usually stopped, and SIGTERM how a shutdown
  // stops it. A file left behind would name a pid the OS can later give to another process.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    it(`removes its status file when stopped with ${signal}`, async () => {
      h.setIssues([]);
      const statusFile = join(h.home, ".shipit", "status.json");
      const factory = h.start(["start"], { timeoutMs: 30_000 });
      await until("a poll", () => existsSync(statusFile) && readFileSync(statusFile, "utf8").includes('"lastPollAt":"'));
      process.kill((JSON.parse(readFileSync(statusFile, "utf8")) as { pid: number }).pid, signal);
      const out = await factory;
      expect(out.code).not.toBe(0);
      expect(existsSync(statusFile)).toBe(false);
    });
  }
});
