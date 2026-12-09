import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const ORCHESTRATOR_LINE =
  "You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.";

describe("models per issue or per repo", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  function writeConfig(extra: { topLevel?: string; repo?: string }) {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(
      join(h.home, ".shipit", "shipit.yml"),
      `pollIntervalSeconds: 60
concurrency: 3
${extra.topLevel ?? ""}
repos:
  - github: acme/widget
    path: ${h.repo}
${extra.repo ?? ""}
`,
    );
  }

  /** The `-p` prompt each claude run received, keyed by issue number. */
  function prompts(): Map<number, string> {
    const out = new Map<number, string>();
    for (const call of h.calls("claude")) {
      const prompt = call.argv[call.argv.indexOf("-p") + 1]!;
      out.set(Number(/^\/buildkit #(\d+)/.exec(prompt)![1]), prompt);
    }
    return out;
  }

  it("takes each model from the issue's Models line, then the repo, then the top level", () => {
    writeConfig({ topLevel: "models:\n  review: opus", repo: "    models:\n      build: sonnet" });
    h.setIssues([
      { repo: "acme/widget", number: 7, title: "Seven", body: "Do the thing.\n\nModels: build haiku\n", labels: ["factory:ready"] },
      { repo: "acme/widget", number: 8, title: "Eight", body: "No models line here.", labels: ["factory:ready"] },
    ]);
    h.setClaude({ result: "BLOCKED: test; n/a; n/a" });

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code).toBe(0);

    expect(h.calls("claude")).toHaveLength(2);
    const p = prompts();
    expect([...p.keys()].sort()).toEqual([7, 8]);
    expect(p.get(7)!.split("\n")[0]).toBe("/buildkit #7 --build-model haiku --review-model opus");
    expect(p.get(8)!.split("\n")[0]).toBe("/buildkit #8 --build-model sonnet --review-model opus");
    for (const prompt of p.values()) expect(prompt).toContain(ORCHESTRATOR_LINE);
    // Model choices ride inside the prompt, never as claude CLI flags.
    for (const call of h.calls("claude")) {
      expect(call.argv).not.toContain("--model");
      expect(call.argv).not.toContain("--build-model");
    }
  });

  it("passes neither argument when no model is set anywhere", () => {
    writeConfig({});
    h.setIssues([{ repo: "acme/widget", number: 9, title: "Nine", body: "Plain.", labels: ["factory:ready"] }]);
    h.setClaude({ result: "BLOCKED: test; n/a; n/a" });

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code).toBe(0);

    const prompt = prompts().get(9)!;
    expect(prompt.split("\n")[0]).toBe("/buildkit #9");
    expect(prompt).not.toContain("--build-model");
    expect(prompt).not.toContain("--review-model");
    expect(prompt).toContain(ORCHESTRATOR_LINE);
  });

  it("F1.4a, F1.4b: an issue's Models line sets only the build model; its review half is ignored", () => {
    writeConfig({ topLevel: "models:\n  build: sonnet\n  review: opus" });
    h.setIssues([
      { repo: "acme/widget", number: 10, title: "Ten", body: "Models: build haiku · review haiku\n", labels: ["factory:ready"] },
      { repo: "acme/widget", number: 11, title: "Eleven", body: "Models: review haiku\n", labels: ["factory:ready"] },
      { repo: "acme/widget", number: 15, title: "Fifteen", body: "Models: build haiku · review $(id)\n", labels: ["factory:ready"] },
    ]);
    h.setClaude({ result: "BLOCKED: test; n/a; n/a" });

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code).toBe(0);

    const p = prompts();
    expect(p.get(10)!.split("\n")[0]).toBe("/buildkit #10 --build-model haiku --review-model opus");
    expect(p.get(11)!.split("\n")[0]).toBe("/buildkit #11 --build-model sonnet --review-model opus");
    // An unusable review half is ignored too: the issue runs, and the name never reaches the prompt.
    expect(p.get(15)!.split("\n")[0]).toBe("/buildkit #15 --build-model haiku --review-model opus");
    expect(p.get(15)).not.toContain("$(id)");
  });

  it("F1.4c: an issue with an invalid build model is blocked with the reason, and no claude starts for it", () => {
    writeConfig({});
    h.setIssues([
      { repo: "acme/widget", number: 12, title: "Twelve", body: "Models: build haiku;touch$IFS/tmp/x\n", labels: ["factory:ready"] },
      { repo: "acme/widget", number: 13, title: "Thirteen", body: "Plain.", labels: ["factory:ready"] },
    ]);
    h.setClaude({ result: "BLOCKED: test; n/a; n/a" });

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code).toBe(0);

    // Only the valid issue ran.
    expect(h.calls("claude")).toHaveLength(1);
    expect([...prompts().keys()]).toEqual([13]);
    const twelve = h.issues().find((i) => i.number === 12)!;
    expect(twelve.labels).toEqual(["factory:blocked"]);
    expect(twelve.comments).toHaveLength(1);
    expect(twelve.comments![0]).toContain("invalid build model in Models line");
  });

  it("F1.4d: start refuses a model name in shipit.yml outside [A-Za-z0-9._-]{1,64}, naming each field", () => {
    writeConfig({ topLevel: "models:\n  review: opus --x", repo: "    models:\n      build: claude-sonnet-4-5[1m]" });
    h.setIssues([{ repo: "acme/widget", number: 14, title: "Fourteen", body: "Plain.", labels: ["factory:ready"] }]);

    const out = h.run(["start", "--max-polls", "1"]);
    expect(out.code).not.toBe(0);
    expect(out.code).not.toBeNull();
    expect(out.stderr).toMatch(/^models\.review: /m);
    expect(out.stderr).toMatch(/^repos\[0\]\.models\.build: /m);
    expect(h.calls("claude")).toHaveLength(0);
    expect(h.issues()[0]!.labels).toEqual(["factory:ready"]);
  });
});
