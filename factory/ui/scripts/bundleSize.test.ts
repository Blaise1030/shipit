// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUDGET_BYTES, gzippedJsBytes } from "./bundleSize.ts";

const SCRIPT = fileURLToPath(new URL("bundleSize.ts", import.meta.url));

describe("F6.5: the bundle budget", () => {
  let dist: string;
  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), "ui-dist-"));
    mkdirSync(join(dist, "assets"));
  });
  afterEach(() => rmSync(dist, { recursive: true, force: true }));

  const check = () => spawnSync(process.execPath, [SCRIPT, dist], { encoding: "utf8" });

  it("counts every JavaScript file the build writes, gzipped, and passes the build at 300 KB or less", () => {
    expect(BUDGET_BYTES).toBe(300 * 1024);
    writeFileSync(join(dist, "assets", "a.js"), "x".repeat(10_000));
    writeFileSync(join(dist, "assets", "b.js"), randomBytes(1000));
    writeFileSync(join(dist, "assets", "style.css"), randomBytes(500_000)); // not JavaScript
    const bytes = gzippedJsBytes(dist);
    expect(bytes).toBeGreaterThan(1000);
    expect(bytes).toBeLessThan(1200);
    const out = check();
    expect(out.status).toBe(0);
    expect(out.stdout).toMatch(/^UI JavaScript: \d+(\.\d)? KB gzipped \(budget 300 KB\)$/m);
  });

  it("fails the build when the JavaScript is over 300 KB gzipped", () => {
    // Random bytes don't compress: just over the budget once gzipped.
    writeFileSync(join(dist, "assets", "big.js"), randomBytes(200 * 1024));
    writeFileSync(join(dist, "assets", "more.mjs"), randomBytes(101 * 1024));
    expect(gzippedJsBytes(dist)).toBeGreaterThan(BUDGET_BYTES);
    const out = check();
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/over the 300 KB budget/);
  });
});
