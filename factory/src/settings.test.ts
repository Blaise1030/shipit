import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildState } from "./graph.ts";
import { busyRepos, readSettings, writeSettings, type Settings } from "./settings.ts";
import type { CollectedRepo, CollectedRequest, CollectedWork } from "./status.ts";

let dir: string;
let file: string;
let clone: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "settings-"));
  file = join(dir, "shipit.yml");
  clone = join(dir, "widget");
  mkdirSync(clone);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const YAML = (path: string) => `# Queue
concurrency: 2   # keep it low
pollIntervalSeconds: 600

# Models
models:
  build: sonnet
  review: "sonnet"    # cheaper
labels:
  ready: factory:go
worktreeRoot: ~/wt
logDir: ~/logs
allowedTools: [Read]
ui:
  port: 0
repos:
  - github: acme/widget   # main
    path: ${path}
    models:
      build: opus
  - github: acme/gadget
    path: ~/src/gadget
`;

/** What readSettings answers for YAML(clone), written out by hand. */
const SETTINGS = (path: string): Settings => ({
  concurrency: 2, pollIntervalSeconds: 600, runTimeoutMinutes: 90,
  models: { build: "sonnet", review: "sonnet" },
  repos: [
    { github: "acme/widget", path, models: { build: "opus" } },
    { github: "acme/gadget", path: "~/src/gadget" },
  ],
});

describe("readSettings", () => {
  it("F5.1, F5.7: answers each setting's value, defaults for those left out, paths as written, and nothing else", () => {
    writeFileSync(file, YAML(clone));
    expect(readSettings(file)).toEqual(SETTINGS(clone));
  });

  it("F5.1: answers budgetUsd when the file sets it, and defaults for an empty file's queue", () => {
    writeFileSync(file, "budgetUsd: 2.5\nrepos:\n  - github: acme/widget\n    path: /src/w\n");
    expect(readSettings(file)).toEqual({
      concurrency: 3, pollIntervalSeconds: 60, runTimeoutMinutes: 90, budgetUsd: 2.5, models: {},
      repos: [{ github: "acme/widget", path: "/src/w" }],
    });
  });
});

describe("writeSettings", () => {
  it("F5.2: writes only the values that differ, keeping comments, spacing, key order and every other field", () => {
    const before = YAML(clone);
    writeFileSync(file, before);
    const next = SETTINGS(clone);
    next.concurrency = 1;
    next.models.review = "opus";
    next.repos[1]!.path = clone;
    expect(writeSettings(file, next, [])).toEqual({ ok: true });
    expect(readFileSync(file, "utf8")).toBe(before
      .replace("concurrency: 2   #", "concurrency: 1   #")
      .replace(`review: "sonnet"    #`, "review: opus    #")
      .replace("path: ~/src/gadget", `path: ${clone}`));
  });

  it("F5.2: adds a setting the file left out, removes one cleared, and keeps every comment", () => {
    writeFileSync(file, YAML(clone));
    const next = SETTINGS(clone);
    next.runTimeoutMinutes = 30;
    next.budgetUsd = 4;
    next.models = { build: "sonnet" };
    next.repos[0]!.models = {};
    expect(writeSettings(file, next, [])).toEqual({ ok: true });
    // A key added or removed: yaml writes the file again, comments kept (a removed key's own comment goes with it),
    // spacing before a comment made one space, new keys last.
    expect(readFileSync(file, "utf8")).toBe(`# Queue
concurrency: 2 # keep it low
pollIntervalSeconds: 600

# Models
models:
  build: sonnet
labels:
  ready: factory:go
worktreeRoot: ~/wt
logDir: ~/logs
allowedTools: [ Read ]
ui:
  port: 0
repos:
  - github: acme/widget # main
    path: ${clone}
  - github: acme/gadget
    path: ~/src/gadget
runTimeoutMinutes: 30
budgetUsd: 4
`);
  });

  it("F5.2: saving the values it read leaves the file byte for byte as it was", () => {
    writeFileSync(file, YAML(clone));
    expect(writeSettings(file, SETTINGS(clone), [])).toEqual({ ok: true });
    expect(readFileSync(file, "utf8")).toBe(YAML(clone));
  });

  it("F5.2: a repo removed from the middle takes its own comment with it; the repos left keep theirs", () => {
    const three = (middle: string) => `repos:\n  - github: acme/widget # first\n    path: ${clone}\n${middle}  - github: acme/sprocket # third\n    path: ${clone}\n`;
    writeFileSync(file, three(`  - github: acme/gadget # middle\n    path: ${clone}\n`));
    const next: Settings = { ...SETTINGS(clone), concurrency: 3, pollIntervalSeconds: 60, models: {}, repos: [{ github: "acme/widget", path: clone }, { github: "acme/sprocket", path: clone }] };
    expect(writeSettings(file, next, [])).toEqual({ ok: true });
    expect(readFileSync(file, "utf8")).toBe(three(""));
  });

  it("F5.2: writes a new file and renames it over the old one, so a reader never sees half a file, and keeps its mode", () => {
    writeFileSync(file, YAML(clone));
    chmodSync(file, 0o600);
    const inode = statSync(file).ino;
    const next = SETTINGS(clone);
    next.concurrency = 1;
    expect(writeSettings(file, next, [])).toEqual({ ok: true });
    expect(statSync(file).ino).not.toBe(inode);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).sort()).toEqual(["shipit.yml", "widget"]);
  });

  it("F5.2: a shipit.yml that is a symlink stays one; the file it points at changes", () => {
    const real = join(dir, "real.yml");
    writeFileSync(real, YAML(clone));
    symlinkSync(real, file);
    const next = SETTINGS(clone);
    next.concurrency = 1;
    expect(writeSettings(file, next, [])).toEqual({ ok: true });
    expect(readSettings(real).concurrency).toBe(1);
    expect(readSettings(file).concurrency).toBe(1);
  });

  it("F5.3: refuses what validate would, each error by field path, and leaves the file unchanged", () => {
    writeFileSync(file, YAML(clone));
    const next = SETTINGS(clone);
    next.concurrency = 0;
    next.pollIntervalSeconds = -1;
    next.models.build = "opus; rm -rf /";
    next.repos[1]!.github = "acme/widget";
    expect(writeSettings(file, next, [])).toEqual({
      ok: false,
      errors: [
        { path: "pollIntervalSeconds", message: "must be a number greater than 0" },
        { path: "concurrency", message: "must be a whole number greater than 0" },
        { path: "models.build", message: "must be 1 to 64 letters, digits, '.', '_' or '-'" },
        { path: "repos[1].github", message: "same repo as repos[0]" },
      ],
    });
    expect(readFileSync(file, "utf8")).toBe(YAML(clone));
  });

  it("F5.3: refuses labels the file already shares between roles (duplicateLabels), and the file is unchanged", () => {
    const yaml = YAML(clone).replace("  ready: factory:go\n", "  ready: factory:go\n  blocked: factory:go\n");
    writeFileSync(file, yaml);
    const next = SETTINGS(clone);
    next.concurrency = 1;
    expect(writeSettings(file, next, [])).toEqual({ ok: false, errors: [{ path: "labels.blocked", message: "same name as labels.ready" }] });
    expect(readFileSync(file, "utf8")).toBe(yaml);
  });

  it("F5.3, F5.7: refuses a field that isn't a setting, a missing one and a wrong shape, and writes nothing", () => {
    writeFileSync(file, YAML(clone));
    const next = { ...SETTINGS(clone), labels: { ready: "x" }, allowedTools: ["Bash"] } as unknown as Settings;
    delete (next as Partial<Settings>).runTimeoutMinutes;
    expect(writeSettings(file, next, [])).toEqual({
      ok: false,
      errors: [
        { path: "labels", message: "not a setting" },
        { path: "allowedTools", message: "not a setting" },
        { path: "runTimeoutMinutes", message: "required" },
      ],
    });
    expect(writeSettings(file, { ...SETTINGS(clone), repos: "x" } as unknown as Settings, [])).toEqual({ ok: false, errors: [{ path: "repos", message: "must be a list" }] });
    expect(writeSettings(file, { ...SETTINGS(clone), repos: [{ github: "a/b", path: clone, worktreeRoot: "/" }] } as unknown as Settings, []))
      .toEqual({ ok: false, errors: [{ path: "repos[0].worktreeRoot", message: "not a setting" }] });
    expect(readFileSync(file, "utf8")).toBe(YAML(clone));
  });

  it("F5.3: refuses a changed repo path that isn't an absolute path to a directory, since claude runs there", () => {
    writeFileSync(file, YAML(clone));
    for (const [path, message] of [["src/widget", "must be an absolute path"], [join(dir, "missing"), "must be an existing directory"], [join(dir, "shipit.yml"), "must be an existing directory"]] as const) {
      const next = SETTINGS(clone);
      next.repos[0]!.path = path;
      expect(writeSettings(file, next, [])).toEqual({ ok: false, errors: [{ path: "repos[0].path", message }] });
    }
    expect(readFileSync(file, "utf8")).toBe(YAML(clone));
  });

  /** The minimal file around `body`: one repo, so validate passes. */
  const small = (body: string) => `${body}repos:\n  - github: acme/widget\n    path: ${clone}\n`;
  const base = (): Settings => ({ concurrency: 3, pollIntervalSeconds: 60, runTimeoutMinutes: 90, models: {}, repos: [{ github: "acme/widget", path: clone }] });

  it("F5.2: sets a model role the file leaves blank (`review:` with no value)", () => {
    writeFileSync(file, small("models:\n  build: sonnet\n  review:\n"));
    expect(writeSettings(file, { ...base(), models: { build: "sonnet", review: "opus" } }, [])).toEqual({ ok: true });
    expect(readFileSync(file, "utf8")).toBe(small("models:\n  build: sonnet\n  review: opus\n"));
  });

  it("F5.2: a removed key's comment stays in the file, as does a blank mapping's commented-out lines", () => {
    writeFileSync(file, small("# Default models\nmodels:\n  build: sonnet\n# Spend cap\nbudgetUsd: 10\n"));
    expect(writeSettings(file, base(), [])).toEqual({ ok: true });
    const cleared = readFileSync(file, "utf8");
    expect(cleared).toContain("# Default models\n");
    expect(cleared).toContain("# Spend cap\n");
    expect(readSettings(file)).toEqual(base());

    writeFileSync(file, small("models:\n  # build: sonnet\n  # review: opus\n"));
    expect(writeSettings(file, { ...base(), models: { build: "opus" } }, [])).toEqual({ ok: true });
    const set = readFileSync(file, "utf8");
    expect(set).toContain("# build: sonnet");
    expect(set).toContain("# review: opus");
    expect(readSettings(file).models).toEqual({ build: "opus" });
  });

  it("F5.3, F5.7: refuses to change a value with a YAML anchor, which would change its aliases too, and the file is unchanged", () => {
    const yaml = small("concurrency: &c 3\nrunTimeoutMinutes: *c\nworktreeRoot: /wt\n").replace(`path: ${clone}`, `path: &p ${clone}`) + "logDir: *p\n";
    writeFileSync(file, yaml);
    const next = base();
    next.concurrency = 2;
    next.repos[0]!.path = dir;
    expect(writeSettings(file, next, [])).toEqual({
      ok: false,
      errors: [
        { path: "concurrency", message: "has a YAML anchor that other fields use: edit shipit.yml by hand" },
        { path: "repos[0].path", message: "has a YAML anchor that other fields use: edit shipit.yml by hand" },
      ],
    });
    expect(readFileSync(file, "utf8")).toBe(yaml);
  });
});

describe("F5.5: a busy repo", () => {
  const message = (repo: string) => `${repo} has running or in-review issues; change it when they're done`;

  it("can't be removed or have its path changed; the file is unchanged, and its models and other repos still save", () => {
    writeFileSync(file, YAML(clone));
    const removed = SETTINGS(clone);
    removed.repos.shift();
    expect(writeSettings(file, removed, ["acme/widget"])).toEqual({ ok: false, errors: [{ path: "repos", message: message("acme/widget") }] });
    const moved = SETTINGS(clone);
    moved.repos[1]!.path = dir;
    // A busy name may differ in case from the file's: GitHub's names ignore case.
    expect(writeSettings(file, moved, ["acme/widget", "Acme/Gadget"])).toEqual({ ok: false, errors: [{ path: "repos[1].path", message: message("Acme/Gadget") }] });
    expect(readFileSync(file, "utf8")).toBe(YAML(clone));

    const models = SETTINGS(clone);
    models.repos[0]!.models = { build: "sonnet" };
    models.repos[1]!.path = dir;
    expect(writeSettings(file, models, ["acme/widget"])).toEqual({ ok: true });
    expect(readSettings(file).repos).toEqual([{ github: "acme/widget", path: clone, models: { build: "sonnet" } }, { github: "acme/gadget", path: dir }]);
  });

  it("is one with a running or in-review issue in the in-memory state's open rows, by the issue's own repo", () => {
    const work = (repo: string, number: number, state: CollectedWork["state"]): CollectedWork => ({ repo, number, title: "t", createdAt: null, state, pr: null });
    const request = (number: number, stage: CollectedRequest["stage"], wait: string, slices: CollectedWork[] = []): CollectedRequest =>
      ({ number, title: "f", createdAt: "2026-12-01T00:00:00Z", stage, wait, questions: [], slices });
    const now = new Date("2026-12-10T00:00:00Z");
    const collected: CollectedRepo[] = [
      { github: "acme/review", requests: [], issues: [work("acme/review", 1, "inReview")] },
      { github: "acme/run", requests: [], issues: [work("acme/run", 2, "running")] },
      // A slice runs in its own repo's clone, not the feature's.
      { github: "acme/feature", requests: [request(3, "tracking", "waits for slices #4 (0 of 1 closed)", [work("acme/slices", 4, "running")])], issues: [] },
      { github: "acme/spec", requests: [request(5, "spec", "running")], issues: [] },
      { github: "acme/idle", requests: [request(6, "spec", "waits for your approval (spec)")], issues: [work("acme/idle", 7, "blocked"), work("acme/idle", 8, "waiting")] },
      { github: "acme/gone", requests: [], issues: [work("acme/gone", 9, "running")] },
    ];
    const first = buildState(collected, null, now);
    expect(busyRepos(first).sort()).toEqual(["acme/gone", "acme/review", "acme/run", "acme/slices", "acme/spec"]);
    // A row the next poll no longer sees is closed: it holds nothing.
    const later = buildState([{ github: "acme/idle", requests: [], issues: [] }], first, now);
    expect(busyRepos(later)).toEqual([]);
    expect(busyRepos(null)).toEqual([]);
  });
});
