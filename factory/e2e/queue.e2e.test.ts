import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const READY = "factory:ready";

/** Waits until `check` is true, polling every 50 ms; fails after `ms`. */
async function until(what: string, check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * Waits for `n` polls to end, each seen as a new lastPollAt in status.json (written at a poll's end):
 * the last `n - 1` of them ran whole while it waited. Waiting on polls, not on a count of gh calls,
 * keeps it right however many calls a poll makes.
 */
async function polls(h: Harness, n: number): Promise<void> {
  const file = join(h.home, ".shipit", "status.json");
  const lastPoll = () => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { lastPollAt: string }).lastPollAt : null);
  for (let i = 1; i <= n; i++) {
    const before = lastPoll();
    await until(`poll ${i} of ${n} to end`, () => lastPoll() !== before);
  }
}

describe("the queue runs a few at a time", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  it("runs at most 2 at once, oldest first across repos, and leaves waiting issues' labels alone", async () => {
    // Two watched repos, each its own clone of origin. acme/alpha is listed first, but
    // acme/beta holds the two oldest issues: a repo-by-repo claim would take alpha's.
    const beta = join(h.root, "beta");
    expect(h.exec("git", ["clone", "-q", h.origin, beta]).code).toBe(0);
    mkdirSync(join(h.home, ".shipit"));
    h.writeConfig(`pollIntervalSeconds: 0.2
concurrency: 2
repos:
  - github: acme/alpha
    path: ${h.repo}
  - github: acme/beta
    path: ${beta}
`,
    );
    h.setIssues([
      { repo: "acme/alpha", number: 1, title: "a1", createdAt: "2026-12-03T00:00:00Z", labels: [READY] },
      { repo: "acme/alpha", number: 3, title: "a3", createdAt: "2026-12-05T00:00:00Z", labels: [READY] },
      { repo: "acme/alpha", number: 5, title: "a5", createdAt: "2026-12-04T00:00:00Z", labels: [READY] },
      { repo: "acme/beta", number: 2, title: "b2", createdAt: "2026-12-01T00:00:00Z", labels: [READY] },
      { repo: "acme/beta", number: 4, title: "b4", createdAt: "2026-12-02T00:00:00Z", labels: [READY] },
    ]);
    const release = join(h.root, "release");
    mkdirSync(release);
    const releaseIssue = (n: number) => writeFileSync(join(release, String(n)), "");
    h.setClaude({ holdUntil: join(release, "{issue}"), result: "DONE: PR https://github.com/acme/x/pull/1; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only" });
    const started = () => h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!.match(/^\/buildkit #(\d+)/)![1]);
    const labels = (repo: string, n: number) => h.issues().find((i) => i.repo === repo && i.number === n)!.labels;

    // No --max-polls: a poll costs about 45 fake gh calls, so a fixed count of them, not the queue,
    // set how long this test took (#61). It runs until the test has seen the queue drain, then is stopped.
    const factory = h.start(["start"], { timeoutMs: 30_000 });
    let out!: Awaited<ReturnType<typeof factory.stop>>;
    try {
      // The first poll fills both slots with beta's two oldest issues, each in its own worktree.
      await until("two runs", () => started().length === 2);
      expect(started().sort()).toEqual(["2", "4"]);
      const tip = h.exec("git", ["--git-dir", h.origin, "rev-parse", "main"]).stdout.trim();
      for (const n of [2, 4]) {
        const worktree = join(h.home, ".shipit", "worktrees", "acme-beta", `issue-${n}`);
        expect(existsSync(worktree)).toBe(true);
        expect(h.exec("git", ["-C", worktree, "rev-parse", "HEAD"]).stdout.trim()).toBe(tip);
      }

      // Two more whole polls while both slots are busy: no third run, and the waiting issues keep their labels.
      await polls(h, 3);
      expect(started()).toHaveLength(2);
      for (const n of [1, 3, 5]) expect(labels("acme/alpha", n)).toEqual([READY]);
      const edited = h.calls("gh").filter((c) => c.argv[1] === "edit").map((c) => `${c.argv[4]}#${c.argv[2]}`);
      expect(edited.sort()).toEqual(["acme/beta#2", "acme/beta#4"]);

      // Release one: the slot goes to the oldest waiting issue, alpha#1, not alpha's first listed.
      releaseIssue(2);
      await until("a third run", () => started().length === 3);
      expect(started()[2]).toBe("1");
      expect(labels("acme/alpha", 3)).toEqual([READY]);
      expect(labels("acme/alpha", 5)).toEqual([READY]);

      // Release the rest as they start: the queue drains oldest first.
      for (const n of [4, 1]) releaseIssue(n);
      await until("all five runs", () => started().length === 5);
      // Both may start in one poll, so their processes' order is loose; stdout's claim order isn't.
      expect(started().slice(3).sort()).toEqual(["3", "5"]);

      // Every run reports DONE, so once the last two end, a poll moves all five to in review.
      for (const n of [3, 5]) releaseIssue(n);
      await until("all five in review", () => h.issues().every((i) => i.labels.join() === "factory:in-review"));
    } finally {
      for (const n of [1, 2, 3, 4, 5]) releaseIssue(n);
      out = await factory.stop(); // also on a failed assertion, so the factory doesn't poll on to the harness's kill
    }
    expect(out.stderr).toBe("");
    expect(out.stdout.match(/^\S+ claimed$/gm)).toEqual(["acme/beta#2", "acme/beta#4", "acme/alpha#1", "acme/alpha#5", "acme/alpha#3"].map((k) => `${k} claimed`));
    expect(out.code).toBe(143); // still running until the test's SIGTERM: it hadn't crashed
    expect(h.claudePeak()).toBe(2);
    expect(h.issues().map((i) => i.labels)).toEqual(Array(5).fill(["factory:in-review"]));
  }, 40_000);

  it("doesn't claim a running issue again when it gets the ready label back, even with a slot free", async () => {
    mkdirSync(join(h.home, ".shipit"));
    h.writeConfig(`pollIntervalSeconds: 0.2
concurrency: 2
repos:
  - github: acme/alpha
    path: ${h.repo}
`,
    );
    h.setIssues([{ repo: "acme/alpha", number: 1, title: "a1", createdAt: "2026-12-01T00:00:00Z", labels: [READY] }]);
    const release = join(h.root, "release");
    h.setClaude({ holdUntil: release, result: "DONE: PR https://github.com/acme/x/pull/1; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only" });

    const factory = h.start(["start"], { timeoutMs: 30_000 });
    let out!: Awaited<ReturnType<typeof factory.stop>>;
    try {
      await until("the run", () => h.calls("claude").length === 1);
      h.setIssues(h.issues().map((i) => ({ ...i, labels: [...i.labels, READY] })));
      await polls(h, 3); // two whole polls see it ready while it runs
      expect(h.calls("claude")).toHaveLength(1);
      expect(h.calls("gh").filter((c) => c.argv[1] === "edit")).toHaveLength(1);
      // Take ready off again, so the finished run isn't rightly claimed anew before the factory stops.
      h.setIssues(h.issues().map((i) => ({ ...i, labels: i.labels.filter((l) => l !== READY) })));
      writeFileSync(release, "");
      await until("the run in review", () => h.issues()[0]!.labels.join() === "factory:in-review");
    } finally {
      writeFileSync(release, "");
      out = await factory.stop(); // also on a failed assertion
    }
    expect(out.stderr).toBe("");
    expect(out.code).toBe(143); // still running until the test's SIGTERM: it hadn't crashed
    expect(h.claudePeak()).toBe(1);
  }, 40_000);
});
