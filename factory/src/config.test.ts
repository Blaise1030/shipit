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

  it("reads models at the top level and per repo, both halves, names as written", () => {
    const file = join(dir, "shipit.yml");
    writeFileSync(file, `models:
  build: sonnet
  review: opus
repos:
  - github: acme/widget
    path: /src/widget
    models:
      build: haiku
      review: claude-opus-4-1[1m]
  - github: acme/gadget
    path: /src/gadget
`);
    const loaded = loadConfig(file);
    if (!loaded.ok) throw new Error(loaded.errors.join("\n"));
    expect(loaded.config.models).toEqual({ build: "sonnet", review: "opus" });
    expect(loaded.config.repos.map((r) => r.models)).toEqual([{ build: "haiku", review: "claude-opus-4-1[1m]" }, undefined]);
  });
});
