// The takeover race, forced step by step through node:fs: real processes can't be made to
// interleave inside a gap a few syscalls wide.
import * as fs from "node:fs";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { claimStatus } from "./status.ts";

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return { ...real, linkSync: vi.fn(real.linkSync), rmSync: vi.fn(real.rmSync) };
});

let dir: string;
let path: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "shipit-status-lock-")));
  path = join(dir, "status.json");
});
afterEach(() => {
  vi.mocked(fs.linkSync).mockReset();
  vi.mocked(fs.rmSync).mockReset();
  rmSync(dir, { recursive: true, force: true });
});

it("never lets two starts both win when the stale file one saw has already been removed", async () => {
  const real = await vi.importActual<typeof import("node:fs")>("node:fs");
  // Start A's first link meets a stale file, which another start (B) removes before A reads it.
  let first = true;
  vi.mocked(fs.linkSync).mockImplementation((from, to) => {
    if (to === path && first) {
      first = false;
      throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
    }
    return real.linkSync(from, to);
  });
  // If A then removes the empty path, B's link lands just before: B has won.
  let bWon = false;
  vi.mocked(fs.rmSync).mockImplementation((target, opts) => {
    if (target === path && !real.existsSync(path)) {
      real.writeFileSync(path, JSON.stringify({ pid: 222, startedAt: "2026-12-10T00:00:00.000Z", lastPollAt: null, repos: [] }));
      bWon = true;
    }
    return real.rmSync(target, opts);
  });

  const a = claimStatus(path, { pid: 111, now: new Date(), alive: (pid) => pid === 222 });

  expect(a.ok && bWon).toBe(false);
  expect(JSON.parse(real.readFileSync(path, "utf8")).pid).toBe(a.ok ? 111 : 222);
});

it("still takes over a stale file under the takeover lock", () => {
  writeFileSync(path, JSON.stringify({ pid: 999, startedAt: "x", lastPollAt: null, repos: [] }));
  const a = claimStatus(path, { pid: 111, now: new Date(), alive: () => false });
  expect(a.ok).toBe(true);
});
