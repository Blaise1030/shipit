import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const READY = "factory:ready";
const MARKER = "<!-- shipit-factory:untrusted-label -->";

describe("only collaborators steer the factory", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  it("claims only the issue a write-access user readied; the other gets one marked comment across two polls", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(
      join(h.home, ".shipit", "shipit.yml"),
      `pollIntervalSeconds: 0.2
concurrency: 2
repos:
  - github: acme/widget
    path: ${h.repo}
`,
    );
    h.setPermissions("acme/widget", { owner: "admin", mallory: "read" });
    h.setIssues([
      // #7 is the older issue, so the queue would take it first. The owner's earlier ready doesn't count:
      // mallory added it last.
      {
        repo: "acme/widget", number: 7, title: "from mallory", createdAt: "2026-12-01T00:00:00Z", labels: [READY],
        labelEvents: [
          { event: "labeled", label: READY, actor: "owner" },
          { event: "unlabeled", label: READY, actor: "owner" },
          { event: "labeled", label: READY, actor: "mallory" },
        ],
      },
      {
        repo: "acme/widget", number: 8, title: "from owner", createdAt: "2026-12-02T00:00:00Z", labels: [READY],
        labelEvents: [{ event: "labeled", label: READY, actor: "owner" }],
      },
    ]);
    h.setClaude({ result: "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only" });

    const out = h.run(["start", "--max-polls", "2"]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);

    // Only #8 ran.
    const prompts = h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!);
    expect(prompts.map((p) => p.match(/^\/buildkit #(\d+)/)?.[1])).toEqual(["8"]);
    const [seven, eight] = h.issues();
    expect(eight!.labels).toEqual(["factory:in-review"]);

    // #7 keeps its label, and has exactly one comment, marked, naming the label and who may add it.
    expect(seven!.labels).toEqual([READY]);
    expect(seven!.comments).toHaveLength(1);
    expect(seven!.comments![0]).toContain(MARKER);
    expect(seven!.comments![0]).toContain(`\`${READY}\``);
    expect(seven!.comments![0]).toMatch(/collaborator with write access/);
    const edits = h.calls("gh").filter((c) => c.argv[0] === "issue" && c.argv[1] === "edit");
    expect(edits.map((c) => c.argv[2])).not.toContain("7");

    // #7 was checked on both polls, but mallory's permission was read once: it's cached.
    const api = h.calls("gh").filter((c) => c.argv[0] === "api").map((c) => c.argv[1]!);
    expect(api.filter((p) => p.startsWith("repos/acme/widget/issues/7/events")).length).toBe(2);
    expect(api.filter((p) => p === "repos/acme/widget/collaborators/mallory/permission")).toHaveLength(1);
  });
});
