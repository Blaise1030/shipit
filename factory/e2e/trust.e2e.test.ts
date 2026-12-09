import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type FakeIssue, type Harness } from "./harness/index.ts";

const READY = "factory:ready";
const MARKER = "<!-- shipit-factory:untrusted-label -->";

type LabelEvent = NonNullable<FakeIssue["labelEvents"]>[number];

/** `n` events on another label by `owner`: enough of them push the latest ready event onto a later page. */
const noise = (n: number): LabelEvent[] =>
  Array.from({ length: n }, (_, i) => ({ event: i % 2 ? "unlabeled" : "labeled", label: "bug", actor: "owner" }));

describe("only collaborators steer the factory", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  it("claims only issues a write-access user readied; the others get one marked comment across polls and a restart", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(
      join(h.home, ".shipit", "shipit.yml"),
      `pollIntervalSeconds: 0.2
concurrency: 6
repos:
  - github: acme/widget
    path: ${h.repo}
`,
    );
    h.setPermissions("acme/widget", { owner: "admin", maia: "maintain", mallory: "read" });
    h.setIssues([
      // #7 is the oldest, so the queue would take it first. The owner readied it once, but mallory
      // added ready last, after 150 other events (so on a later page), and the owner's later
      // event on another label doesn't count.
      {
        repo: "acme/widget", number: 7, title: "from mallory", createdAt: "2026-12-01T00:00:00Z", labels: [READY, "bug"],
        labelEvents: [
          { event: "labeled", label: READY, actor: "owner" },
          { event: "unlabeled", label: READY, actor: "owner" },
          ...noise(150),
          { event: "labeled", label: READY, actor: "mallory" },
          { event: "labeled", label: "bug", actor: "owner" },
        ],
      },
      // The owner readied #8; mallory's later event on another label doesn't count.
      {
        repo: "acme/widget", number: 8, title: "from owner", createdAt: "2026-12-02T00:00:00Z", labels: [READY, "bug"],
        labelEvents: [{ event: "labeled", label: READY, actor: "owner" }, { event: "labeled", label: "bug", actor: "mallory" }],
      },
      // Readied by an account that no longer exists: GitHub sends no actor.
      {
        repo: "acme/widget", number: 9, title: "from a ghost", createdAt: "2026-12-03T00:00:00Z", labels: [READY],
        labelEvents: [{ event: "labeled", label: READY, actor: "owner" }, { event: "labeled", label: READY, actor: null }],
      },
      // A maintainer: GitHub's legacy permission says write, its role says maintain.
      {
        repo: "acme/widget", number: 10, title: "from maia", createdAt: "2026-12-04T00:00:00Z", labels: [READY],
        labelEvents: [{ event: "labeled", label: READY, actor: "maia" }],
      },
      // An account GitHub answers 404 for: no permission, and the other issues are still claimed.
      {
        repo: "acme/widget", number: 11, title: "from a stranger", createdAt: "2026-12-05T00:00:00Z", labels: [READY],
        labelEvents: [{ event: "labeled", label: READY, actor: "stranger" }],
      },
      // Has ready, but the latest ready event the events feed shows yet is the owner removing it
      // (mallory's re-add not served yet): whoever removed a label didn't add it.
      {
        repo: "acme/widget", number: 12, title: "events behind", createdAt: "2026-12-06T00:00:00Z", labels: [READY],
        labelEvents: [{ event: "labeled", label: READY, actor: "mallory" }, { event: "unlabeled", label: READY, actor: "owner" }],
      },
    ]);
    h.setClaude({ result: "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only" });

    const out = h.run(["start", "--max-polls", "2"]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);

    // Only #8 and #10 ran.
    const ran = () => h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!.match(/^\/buildkit #(\d+)/)?.[1]).sort();
    expect(ran()).toEqual(["10", "8"]);
    const byNumber = (n: number) => h.issues().find((i) => i.number === n)!;
    expect(byNumber(8).labels).toEqual(["bug", "factory:in-review"]);
    expect(byNumber(10).labels).toEqual(["factory:in-review"]);
    // A trusted ready gets no untrusted-label comment.
    for (const n of [8, 10]) expect(byNumber(n).comments ?? []).toEqual([]);

    // #7, #9, #11 and #12 keep their labels, are never edited, and have exactly one comment each: marked,
    // naming the label and who may add it.
    const ignored = () => {
      expect(byNumber(7).labels).toEqual([READY, "bug"]);
      for (const n of [9, 11, 12]) expect(byNumber(n).labels).toEqual([READY]);
      for (const n of [7, 9, 11, 12]) {
        expect(byNumber(n).comments).toHaveLength(1);
        expect(byNumber(n).comments![0]).toContain(MARKER);
        expect(byNumber(n).comments![0]).toContain(`\`${READY}\``);
        expect(byNumber(n).comments![0]).toMatch(/collaborator with write access must add it/);
      }
      const edited = h.calls("gh").filter((c) => c.argv[0] === "issue" && c.argv[1] === "edit").map((c) => c.argv[2]);
      expect(edited).not.toContain("7");
      for (const n of ["9", "11", "12"]) expect(edited).not.toContain(n);
    };
    ignored();

    // #7 was checked on both polls (two pages each), but mallory's permission was read once: it's cached.
    const api = () => h.calls("gh").filter((c) => c.argv[0] === "api").map((c) => c.argv[1]!);
    expect(api().filter((p) => p.startsWith("repos/acme/widget/issues/7/events")).length).toBe(4);
    expect(api().filter((p) => p === "repos/acme/widget/collaborators/mallory/permission")).toHaveLength(1);

    // A restarted factory doesn't comment again.
    const again = h.run(["start", "--max-polls", "1"]);
    expect(again.stderr).toBe("");
    expect(again.code).toBe(0);
    expect(ran()).toEqual(["10", "8"]);
    ignored();
  });

  it("on start, doesn't resume an issue a read-only user labelled building; one comment across restarts; resumes the owner's", () => {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `concurrency: 2\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    h.setPermissions("acme/widget", { owner: "admin", mallory: "read" });
    h.setIssues([
      { repo: "acme/widget", number: 13, title: "planted", labels: ["factory:building"], labelEvents: [{ event: "labeled", label: "factory:building", actor: "mallory" }] },
      { repo: "acme/widget", number: 14, title: "left running", labels: ["factory:building"], labelEvents: [{ event: "labeled", label: "factory:building", actor: "owner" }] },
    ]);
    h.setClaude({ result: "DONE: PR https://github.com/acme/widget/pull/14; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only" });

    for (let start = 0; start < 2; start++) {
      const out = h.run(["start", "--max-polls", "1"]);
      expect(out.stderr).toBe("");
      expect(out.code).toBe(0);
    }

    const ran = h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!.match(/^\/buildkit #(\d+)/)?.[1]);
    expect(ran).toEqual(["14"]);
    const [planted, owners] = h.issues();
    expect(owners!.labels).toEqual(["factory:in-review"]);
    expect(planted!.labels).toEqual(["factory:building"]);
    expect(planted!.comments).toHaveLength(1);
    expect(planted!.comments![0]).toContain(MARKER);
    expect(planted!.comments![0]).toContain("`factory:building`");
  });
});
