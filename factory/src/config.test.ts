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
        labels: {
          ready: "factory:ready", blocked: "factory:blocked", building: "factory:building", inReview: "factory:in-review",
          request: "factory:request", spec: "factory:spec", plan: "factory:plan", tracking: "factory:tracking",
          question: "factory:question", answered: "factory:answered", awaitingApproval: "factory:awaiting-approval",
          approved: "factory:approved", changesRequested: "factory:changes-requested",
        },
        allowedTools: ["Read", "Bash(git:*)"],
        repos: [{ github: "acme/widget", path: join(homedir(), "src", "widget") }],
        ui: { port: 4870 },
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
      review: claude-opus-4-1
  - github: acme/gadget
    path: /src/gadget
`);
    const loaded = loadConfig(file);
    if (!loaded.ok) throw new Error(loaded.errors.join("\n"));
    expect(loaded.config.models).toEqual({ build: "sonnet", review: "opus" });
    expect(loaded.config.repos.map((r) => r.models)).toEqual([{ build: "haiku", review: "claude-opus-4-1" }, undefined]);
  });

  function errorsFor(yaml: string): string[] {
    const file = join(dir, "shipit.yml");
    writeFileSync(file, yaml);
    const loaded = loadConfig(file);
    if (loaded.ok) throw new Error("expected loadConfig to refuse this file");
    return loaded.errors;
  }

  it("names every bad field by its path: unknown keys, wrong types and missing required fields", () => {
    expect(errorsFor(`pollIntervalSeconds: often
concurrency: 0
runTimeoutMinutes: -1
budgetUsd: lots
worktreeRoot: 3
logDir: [a]
models: { build: 5, size: big }
labels: { ready: 7, lanes: x }
allowedTools: [Read, 3]
colour: blue
repos:
  - github: acme/widget
    path: /src/widget
    extra: 1
  - github: not-a-slug
    models: haiku
  - path: /src/gadget
`)).toEqual([
      "pollIntervalSeconds: must be a number greater than 0",
      "concurrency: must be a whole number greater than 0",
      "runTimeoutMinutes: must be a number greater than 0",
      "budgetUsd: must be a number greater than 0",
      "worktreeRoot: must be a string",
      "logDir: must be a string",
      "models.build: must be a string",
      "models.size: unknown key",
      "labels.ready: must be a string",
      "labels.lanes: unknown key",
      "allowedTools[1]: must be a string",
      "colour: unknown key",
      "repos[0].extra: unknown key",
      "repos[1].github: must be owner/name",
      "repos[1].path: required",
      "repos[1].models: must be a mapping",
      "repos[2].github: required",
    ]);
  });

  it("requires a non-empty repos list and a mapping at the top", () => {
    expect(errorsFor("concurrency: 2\n")).toEqual(["repos: required"]);
    expect(errorsFor("repos: []\n")).toEqual(["repos: must list at least one repo"]);
    expect(errorsFor("repos: acme/widget\n")).toEqual(["repos: must be a list"]);
    expect(errorsFor("- a\n- b\n")).toEqual(["(top level): must be a mapping"]);
  });

  it("refuses label names that gh can't take as one label: empty, a comma, a leading dash, or two roles sharing a name", () => {
    const repos = "repos:\n  - github: acme/widget\n    path: /src/widget\n";
    expect(errorsFor(`labels:
  ready: ""
  blocked: "a,b"
  building: "-x"
${repos}`)).toEqual([
      "labels.ready: must not be empty",
      "labels.blocked: must not contain a comma",
      "labels.building: must not start with -",
    ]);
    // inReview left at its default; building takes the default ready name.
    expect(errorsFor(`labels:\n  building: factory:ready\n${repos}`)).toEqual(["labels.building: same name as labels.ready"]);
  });

  it("F1.4d: refuses a model name outside [A-Za-z0-9._-]{1,64}, naming each field's path", () => {
    expect(errorsFor(`models:
  build: claude-sonnet-4-5[1m]
  review: opus --x
repos:
  - github: acme/widget
    path: /src/widget
    models:
      build: ${"x".repeat(65)}
      review: claude-opus-4-1
  - github: acme/gadget
    path: /src/gadget
    models:
      review: haiku;rm
`)).toEqual([
      "models.build: must be 1 to 64 letters, digits, '.', '_' or '-'",
      "models.review: must be 1 to 64 letters, digits, '.', '_' or '-'",
      "repos[0].models.build: must be 1 to 64 letters, digits, '.', '_' or '-'",
      "repos[1].models.review: must be 1 to 64 letters, digits, '.', '_' or '-'",
    ]);
  });

  it("keeps a blank model (null or empty) as valid, so the next level applies", () => {
    const file = join(dir, "shipit.yml");
    writeFileSync(file, "models:\n  build:\n  review: \"\"\nrepos:\n  - github: acme/widget\n    path: /w\n");
    expect(loadConfig(file).ok).toBe(true);
  });

  it("treats a blank models or labels section (every child commented out) as unset, as before validation", () => {
    const file = join(dir, "shipit.yml");
    writeFileSync(file, "models:\n#  build: sonnet\nlabels:\n#  ready: x\nrepos:\n  - github: acme/widget\n    path: /w\n    models:\n");
    const loaded = loadConfig(file);
    if (!loaded.ok) throw new Error(loaded.errors.join("\n"));
    expect(loaded.config.models).toEqual({});
    expect(loaded.config.labels.ready).toBe("factory:ready");
  });

  it("refuses the same repo listed twice, which would claim its issues twice", () => {
    expect(errorsFor("repos:\n  - github: acme/widget\n    path: /a\n  - github: Acme/Widget\n    path: /b\n")).toEqual([
      "repos[1].github: same repo as repos[0]",
    ]);
  });

  it("reads every intake label role, each optional, and checks them like the others", () => {
    const file = join(dir, "shipit.yml");
    writeFileSync(file, "labels:\n  request: q:request\n  changesRequested: q:changes\nrepos:\n  - github: acme/widget\n    path: /w\n");
    const loaded = loadConfig(file);
    if (!loaded.ok) throw new Error(loaded.errors.join("\n"));
    expect(loaded.config.labels.request).toBe("q:request");
    expect(loaded.config.labels.changesRequested).toBe("q:changes");
    expect(loaded.config.labels.spec).toBe("factory:spec");
    expect(errorsFor("labels:\n  question: a,b\n  approved: factory:request\nrepos:\n  - github: acme/widget\n    path: /w\n")).toEqual([
      "labels.question: must not contain a comma",
    ]);
    expect(errorsFor("labels:\n  approved: factory:request\nrepos:\n  - github: acme/widget\n    path: /w\n")).toEqual([
      "labels.approved: same name as labels.request",
    ]);
  });

  it("refuses two label roles whose names differ only in case: GitHub treats them as one label", () => {
    expect(errorsFor("labels:\n  ready: Go\n  blocked: go\nrepos:\n  - github: acme/widget\n    path: /w\n")).toEqual([
      "labels.blocked: same name as labels.ready",
    ]);
  });

  it("F1.9: ui.port defaults to 4870, takes 0 (any free port) to 65535, and rejects anything else", () => {
    const repos = "repos:\n  - github: acme/widget\n    path: /w\n";
    const portOf = (yaml: string) => {
      const file = join(dir, "shipit.yml");
      writeFileSync(file, yaml);
      const loaded = loadConfig(file);
      return loaded.ok ? loaded.config.ui.port : loaded.errors;
    };
    expect(portOf(repos)).toBe(4870);
    expect(portOf(`ui:\n  port: 0\n${repos}`)).toBe(0);
    expect(portOf(`ui:\n  port: 65535\n${repos}`)).toBe(65535);
    for (const bad of ["65536", "-1", "80.5", "'4870'", "null"]) {
      expect(portOf(`ui:\n  port: ${bad}\n${repos}`)).toEqual(["ui.port: must be a whole number from 0 to 65535"]);
    }
    expect(portOf(`ui: 4870\n${repos}`)).toEqual(["ui: must be a mapping"]);
    expect(portOf(`ui:\n  host: 0.0.0.0\n${repos}`)).toEqual(["ui.host: unknown key"]);
  });
});
