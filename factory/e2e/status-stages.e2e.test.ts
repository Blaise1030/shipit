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

describe("F12.1: shipit-factory status shows each request and feature with its stage and what it waits for", () => {
  let h: Harness;
  beforeEach(() => {
    h = createHarness();
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), `pollIntervalSeconds: 0.2\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  });
  afterEach(() => h.cleanup());

  it("lists a running request, a queued request, a spec with a question, a blocked spec and a tracking feature", async () => {
    const w = "acme/widget";
    h.setIssues([
      { repo: w, number: 1, title: "Export to CSV", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:request"] },
      { repo: w, number: 2, title: "Import from CSV", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:request"] },
      { repo: w, number: 3, title: "Dark mode", createdAt: "2026-12-03T00:00:00Z", labels: ["factory:spec"] },
      { repo: w, number: 8, title: "Which themes?", labels: ["factory:question"], parent: 3 },
      { repo: w, number: 4, title: "Offline sync", createdAt: "2026-12-04T00:00:00Z", labels: ["factory:spec", "factory:blocked"] },
      { repo: w, number: 5, title: "Search", createdAt: "2026-12-05T00:00:00Z", labels: ["factory:tracking"] },
      { repo: w, number: 10, title: "Slice 1", labels: [], parent: 5, state: "CLOSED" },
      { repo: w, number: 11, title: "Slice 2", labels: [], parent: 5, state: "CLOSED" },
      { repo: w, number: 12, title: "Slice 3", createdAt: "2026-12-06T00:00:00Z", labels: ["factory:ready"], parent: 5 },
    ]);
    // #1, the oldest runnable issue, takes the one slot and holds it; #12 and #2 wait for a free one.
    const release = join(h.root, "release");
    h.setClaude({ result: DONE, holdUntil: release });
    const statusFile = join(h.home, ".shipit", "status.json");

    const factory = h.start(["start", "--max-polls", "4"], { timeoutMs: 30_000 });
    try {
      await until("a run and a status written after it", () =>
        h.calls("claude").length === 1 && existsSync(statusFile) && readFileSync(statusFile, "utf8").includes('"running":[{'));

      const status = h.run(["status"]);
      expect(status.stderr).toBe("");
      expect(status.code).toBe(0);
      expect(section(status.stdout, "Stages")).toEqual([
        "#1 Export to CSV (request): running",
        "#2 Import from CSV (request): waits for a free slot",
        "#3 Dark mode (spec): waits for questions #8",
        "#4 Offline sync (spec): blocked",
        "#5 Search (tracking): waits for slices #12 (2 of 3 closed)",
      ]);
    } finally {
      writeFileSync(release, "");
    }
    const out = await factory;
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);
  }, 40_000);
});
