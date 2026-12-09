import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

describe("loadConfig", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "factory-config-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reads shipit.yml, fills the default labels and paths, and expands ~", () => {
    const file = join(dir, "shipit.yml");
    writeFileSync(file, `pollIntervalSeconds: 30
concurrency: 2
runTimeoutMinutes: 45
budgetUsd: 5
allowedTools: [Read, "Bash(git:*)"]
repos:
  - github: acme/widget
    path: ~/src/widget
`);
    const loaded = loadConfig(file);
    expect(loaded).toEqual({
      ok: true,
      config: {
        pollIntervalSeconds: 30,
        concurrency: 2,
        runTimeoutMinutes: 45,
        budgetUsd: 5,
        worktreeRoot: join(homedir(), ".shipit", "worktrees"),
        logDir: join(homedir(), ".shipit", "logs"),
        models: {},
        labels: { ready: "factory:ready", blocked: "factory:blocked", building: "factory:building", inReview: "factory:in-review" },
        allowedTools: ["Read", "Bash(git:*)"],
        repos: [{ github: "acme/widget", path: join(homedir(), "src", "widget") }],
      },
    });
  });
});
