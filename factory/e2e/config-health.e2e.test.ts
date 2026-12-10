import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, sdlcFiles, type Harness } from "./harness/index.ts";

const CUSTOM = ["q:ready", "q:blocked", "q:building", "q:review"];
// The intake roles, renamed too, so no factory:* default reaches GitHub.
const INTAKE = ["q:request", "q:spec", "q:plan", "q:tracking", "q:question", "q:answered", "q:awaiting", "q:approved", "q:changes"];
const INTAKE_CONFIG = `  request: q:request
  spec: q:spec
  plan: q:plan
  tracking: q:tracking
  question: q:question
  answered: q:answered
  awaitingApproval: q:awaiting
  approved: q:approved
  changesRequested: q:changes
`;

describe("config validation and repo health", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  function writeConfig(body: string) {
    mkdirSync(join(h.home, ".shipit"), { recursive: true });
    writeFileSync(join(h.home, ".shipit", "shipit.yml"), body);
  }

  it("refuses a bad shipit.yml: exits non-zero, names each bad field by its path, starts nothing", () => {
    writeConfig(`pollIntervalSeconds: often
concurency: 2
repos:
  - github: acme/widget
    path: ${h.repo}
  - github: acme/gadget
`);
    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code).not.toBe(0);
    expect(out.code).not.toBeNull();
    expect(out.stderr).toMatch(/^pollIntervalSeconds: must be a number/m);
    expect(out.stderr).toMatch(/^concurency: unknown key/m);
    expect(out.stderr).toMatch(/^repos\[1\]\.path: required/m);
    expect(out.stdout).not.toMatch(/watching/);
    expect(h.calls("gh")).toEqual([]);
    expect(h.calls("claude")).toEqual([]);

    // `labels` reads the same file and refuses it the same way.
    const labels = h.run(["labels"]);
    expect(labels.code).not.toBe(0);
    expect(labels.stderr).toMatch(/^repos\[1\]\.path: required/m);
    expect(h.calls("gh")).toEqual([]);
  });

  it("prints each repo's state, claims only the healthy repo's issue, uses only the custom labels, and `labels` creates the missing ones", () => {
    const healthy = h.addRepo("healthy", sdlcFiles("q:ready", "q:blocked"));
    const noInit = h.addRepo("noinit", {});
    const mismatch = h.addRepo("mismatch", sdlcFiles("factory:ready", "q:blocked"));
    const missing = h.addRepo("missing", sdlcFiles("q:ready", "q:blocked"));
    writeConfig(`pollIntervalSeconds: 60
concurrency: 4
labels:
  ready: q:ready
  blocked: q:blocked
  building: q:building
  inReview: q:review
${INTAKE_CONFIG}repos:
  - github: acme/healthy
    path: ${healthy}
  - github: acme/noinit
    path: ${noInit}
  - github: acme/mismatch
    path: ${mismatch}
  - github: acme/missing
    path: ${missing}
`);
    for (const repo of ["acme/noinit", "acme/mismatch"]) h.setRepoLabels(repo, [...CUSTOM, ...INTAKE]);
    // More labels than gh lists by default, with the configured ones last: all must still be found.
    const extra = Array.from({ length: 40 }, (_, i) => `extra-${i}`);
    // GitHub ignores case in label names: Q:Building is the configured q:building.
    const healthyLabels = [...extra, "q:ready", "q:blocked", "Q:Building", "q:review", ...INTAKE];
    h.setRepoLabels("acme/healthy", healthyLabels);
    h.setRepoLabels("acme/missing", ["q:ready", "q:blocked", ...INTAKE]);
    h.setIssues(["healthy", "noinit", "mismatch", "missing"].map((name, i) => ({ repo: `acme/${name}`, number: i + 1, title: name, labels: ["q:ready"] })));
    h.setClaude({ result: "BLOCKED: test; n/a; n/a" });

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.stderr).not.toMatch(/poll failed/);
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(/^acme\/healthy\s+watching$/m);
    expect(out.stdout).toMatch(/^acme\/noinit\s+needs \/shipkit init$/m);
    expect(out.stdout).toMatch(/^acme\/mismatch\s+label mismatch: ready is factory:ready in docs\/conventions\/ai-sdlc\.md but q:ready in shipit\.yml$/m);
    expect(out.stdout).toMatch(/^acme\/missing\s+missing labels: q:building, q:review$/m);
    // Each unhealthy repo shows its state instead of watching, never as well.
    expect(out.stdout).not.toMatch(/^acme\/(noinit|mismatch|missing)\s+watching/m);

    // Only the healthy repo's issue is claimed and built. Its run ends BLOCKED, which takes
    // building off and leaves the blocked label to buildkit, so it ends with no factory label.
    expect(out.stdout.match(/^\S+#\d+ claimed$/gm)).toEqual(["acme/healthy#1 claimed"]);
    expect(h.issues().map((i) => [i.repo, i.labels])).toEqual([
      ["acme/healthy", []],
      ["acme/noinit", ["q:ready"]],
      ["acme/mismatch", ["q:ready"]],
      ["acme/missing", ["q:ready"]],
    ]);
    expect(h.calls("claude")).toHaveLength(1);

    // No factory:* default reached GitHub.
    const ghArgs = h.calls("gh").flatMap((c) => c.argv);
    expect(ghArgs.some((a) => a.includes("factory:"))).toBe(false);

    const labels = h.run(["labels"]);
    expect(labels.code).toBe(0);
    expect(labels.stdout).toMatch(/^acme\/missing\s+created q:building$/m);
    expect(labels.stdout).toMatch(/^acme\/missing\s+created q:review$/m);
    expect(labels.stdout.match(/created/g)).toHaveLength(2);
    expect(h.repoLabels("acme/missing")).toEqual(["q:ready", "q:blocked", ...INTAKE, "q:building", "q:review"]);
    expect(h.repoLabels("acme/healthy")).toEqual(healthyLabels);
    for (const repo of ["acme/noinit", "acme/mismatch"]) expect(h.repoLabels(repo)).toEqual([...CUSTOM, ...INTAKE]);
    expect(h.calls("gh").flatMap((c) => c.argv).some((a) => a.includes("factory:"))).toBe(false);
  });
});
