import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type FakeIssue, type Harness } from "./harness/index.ts";

const SPEC = "factory:spec";
const PLAN = "factory:plan";
const BLOCKED = "factory:blocked";
const AWAITING = "factory:awaiting-approval";
const APPROVED = "factory:approved";
const UNTRUSTED = "<!-- shipit-factory:untrusted-label -->";
const RETRY = "remove the `factory:blocked` label";

describe("a failed stage is blocked, and runs again once a collaborator removes blocked", () => {
  let h: Harness;
  beforeEach(() => {
    h = createHarness();
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `pollIntervalSeconds: 0.2\nconcurrency: 3\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  });
  afterEach(() => h.cleanup());

  const prompts = (n: number) => h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!).filter((p) => p.split("\n")[0]!.endsWith(`#${n}`));
  const issue = (n: number) => h.issues().find((i) => i.number === n)!;
  const start = (polls: number) => {
    const out = h.run(["start", "--max-polls", String(polls)]);
    expect(out.code).toBe(0);
  };
  /** `actor` removes blocked from issue `n`, as on GitHub: the events feed shows who did. */
  const unblock = (n: number, actor: string) =>
    h.setIssues(h.issues().map((i): FakeIssue => (i.number !== n ? i : {
      ...i,
      labels: i.labels.filter((l) => l !== BLOCKED),
      labelEvents: [
        ...i.labels.filter((l) => l !== BLOCKED).map((label) => ({ event: "labeled" as const, label, actor: "owner" })),
        { event: "labeled", label: BLOCKED, actor: "factory-bot" },
        { event: "unlabeled", label: BLOCKED, actor },
      ],
    })));

  it("#7's spec ends BLOCKED, #8's approved plan ends DONE: both blocked with one comment; the owner's retry runs #7 again, mallory's is ignored", () => {
    h.setPermissions("acme/widget", { owner: "admin", mallory: "read" });
    h.setIssues([
      { repo: "acme/widget", number: 7, title: "Dark mode everywhere", createdAt: "2026-12-01T00:00:00Z", labels: [SPEC] },
      // A plan the owner approved: its run is expected to end TRACKED.
      { repo: "acme/widget", number: 8, title: "Export to CSV", createdAt: "2026-12-02T00:00:00Z", labels: [PLAN, AWAITING, APPROVED] },
    ]);
    h.setClaude({ result: "Can't reach GitHub.\nBLOCKED: no network" }, 7);
    h.setClaude({ result: "DONE: PR https://github.com/acme/widget/pull/30" }, 8);

    // F7.1: each keeps its stage, loses building, has blocked, and one comment quotes its ending and
    // says to remove blocked to retry. F7.5: #8 keeps awaiting approval and approved, so its retry tracks the plan.
    start(1);
    expect(prompts(7)).toHaveLength(1);
    expect(prompts(8)).toHaveLength(1);
    expect(issue(7).labels).toEqual([SPEC, BLOCKED]);
    expect(issue(8).labels).toEqual([PLAN, AWAITING, APPROVED, BLOCKED]);
    expect(issue(8).comments![0]).toContain("runs the approved plan again");
    for (const [n, ending] of [[7, "BLOCKED: no network"], [8, "DONE: PR https://github.com/acme/widget/pull/30"]] as const) {
      expect(issue(n).comments, `#${n}`).toHaveLength(1);
      expect(issue(n).comments![0], `#${n}`).toContain(ending);
      expect(issue(n).comments![0], `#${n}`).toContain(RETRY);
    }

    // F7.2: blocked, neither runs again, and neither gets another comment.
    start(2);
    expect(prompts(7)).toHaveLength(1);
    expect(prompts(8)).toHaveLength(1);
    expect(issue(7).comments).toHaveLength(1);
    expect(issue(8).comments).toHaveLength(1);

    // F7.3: the owner removes #7's blocked; mallory (read access) removes #8's. Only #7's spec runs again.
    unblock(7, "owner");
    unblock(8, "mallory");
    h.setClaude({ result: "AWAITING_APPROVAL: spec docs/specs/x.md; PR https://github.com/acme/widget/pull/31" }, 7);
    start(1);
    expect(prompts(7)).toHaveLength(2);
    expect(prompts(7)[1]!.split("\n")[0]).toBe("/shipkit spec #7");
    expect(issue(7).labels).toEqual([SPEC, AWAITING]);
    expect(prompts(8)).toHaveLength(1);
    expect(issue(8).labels).toEqual([PLAN, AWAITING, APPROVED]);
    const untrusted = () => issue(8).comments!.filter((c) => c.includes(UNTRUSTED));
    expect(untrusted()).toHaveLength(1);
    expect(untrusted()[0]).toContain(`\`${BLOCKED}\``);

    // Later polls still ignore mallory's removal, and don't say so again.
    start(2);
    expect(prompts(8)).toHaveLength(1);
    expect(untrusted()).toHaveLength(1);

    // F7.5: the owner removes #8's blocked: the approved plan's tracking runs again, not a redraft.
    unblock(8, "owner");
    h.setClaude({ result: "TRACKED: #21, #22" }, 8);
    start(1);
    expect(prompts(8)).toHaveLength(2);
    expect(prompts(8)[1]!.split("\n")[0]).toBe("/shipkit plan #8");
    expect(prompts(8)[1]!.split("\n")).toContain("The owner approved the plan.");
    expect(issue(8).labels).toEqual(["factory:tracking"]);
  }, 120_000);
});
