import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

describe("a run that can't finish is blocked", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  it("leaves BLOCKED to buildkit, and blocks a failed and a timed-out run with a comment each", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(
      join(h.home, ".shipit", "shipit.yml"),
      `concurrency: 3
runTimeoutMinutes: 0.02
repos:
  - github: acme/widget
    path: ${h.repo}
`,
    );
    h.setIssues([1, 2, 3].map((number) => ({ repo: "acme/widget", number, title: `Issue ${number}`, labels: ["factory:ready"] })));
    h.setClaude({ result: "Couldn't build it.\nBLOCKED: x; no output; a human" }, 1);
    h.setClaude({ result: "Tried.\nStill trying.", exitCode: 1 }, 2);
    // Held on a file nobody makes: it outlives the timeout.
    h.setClaude({ result: "DONE: PR https://github.com/acme/widget/pull/9", holdUntil: join(h.root, "never") }, 3);

    const started = Date.now();
    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code).toBe(0);
    // The run that outlives 0.02 minutes (1.2 s) is stopped, not waited out.
    expect(Date.now() - started).toBeLessThan(12_000);

    const logDir = join(h.home, ".shipit", "logs", "acme-widget");
    const logOf = (n: number) => join(logDir, readdirSync(logDir).find((f) => f.startsWith(`issue-${n}-`))!);
    const [first, second, third] = h.issues();

    // BLOCKED: buildkit labels and comments itself; the factory only frees the issue.
    expect(first!.labels).toEqual([]);
    expect(first!.comments ?? []).toEqual([]);

    // Exit 1: blocked, with one comment carrying the exit code, the result's last lines and the log.
    expect(second!.labels).toEqual(["factory:blocked"]);
    expect(second!.comments).toHaveLength(1);
    expect(second!.comments![0]).toContain("exit 1");
    expect(second!.comments![0]).toContain("Tried.\nStill trying.");
    expect(second!.comments![0]).toContain(logOf(2));

    // Timed out: blocked, with one comment giving the reason and the log.
    expect(third!.labels).toEqual(["factory:blocked"]);
    expect(third!.comments).toHaveLength(1);
    expect(third!.comments![0]).toContain("timed out after 0.02 minutes");
    expect(third!.comments![0]).toContain(logOf(3));
  });
});
