import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

describe("shipit-factory smoke", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  // Harness self-checks: they prove the fixtures later slices rely on, not the product.
  it("has a temp repo whose origin is a bare repo holding its main commit", () => {
    const local = h.exec("git", ["rev-parse", "HEAD"]).stdout.trim();
    const remote = h.exec("git", ["ls-remote", "origin", "refs/heads/main"]).stdout.split("\t")[0];
    expect(remote).toBe(local);
    expect(h.exec("git", ["--git-dir", h.origin, "rev-parse", "--is-bare-repository"]).stdout.trim()).toBe("true");
  });

  it("puts the fake gh and claude ahead of any real ones on PATH", () => {
    expect(h.exec("gh", ["issue", "list"]).code).toBe(0);
    expect(h.exec("claude", ["-p", "hello"]).code).toBe(0);
    expect(h.calls("gh")).toEqual([{ argv: ["issue", "list"], cwd: h.repo }]);
    expect(h.calls("claude")).toEqual([{ argv: ["-p", "hello"], cwd: h.repo }]);
  });

  it("keeps git inside the temp repo when the caller has GIT_DIR set (as in a git hook)", () => {
    const outer = createHarness();
    const outerHead = outer.exec("git", ["rev-parse", "HEAD"]).stdout.trim();
    const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = `${outer.repo}/.git`;
    process.env.GIT_WORK_TREE = outer.repo;
    let inner: Harness | undefined;
    try {
      inner = createHarness();
      expect(inner.exec("git", ["rev-parse", "--show-toplevel"]).stdout.trim()).toBe(inner.repo);
      expect(outer.exec("git", ["--git-dir", `${outer.repo}/.git`, "rev-parse", "HEAD"]).stdout.trim()).toBe(outerHead);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      inner?.cleanup();
      outer.cleanup();
    }
  });

  it("runs shipit-factory --help, exits 0 and lists start, status and labels", () => {
    const out = h.run(["--help"]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);
    for (const command of ["start", "status", "labels"]) {
      expect(out.stdout).toMatch(new RegExp(`^\\s*shipit-factory ${command}(\\s|$)`, "m"));
    }
    // --help is pure: it never reaches GitHub or Claude.
    expect(h.calls("gh")).toEqual([]);
    expect(h.calls("claude")).toEqual([]);
  });
});
