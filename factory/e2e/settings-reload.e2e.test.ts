// Slice 8 (#82), F5.4–F5.6 through the real CLI: a saved or hand-edited shipit.yml applies on the next
// poll without a restart, only for the Settings fields; a busy repo can't be removed or moved.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, sdlcFiles, type Harness } from "./harness/index.ts";

const READY = "factory:ready";
const BUILDING = "factory:building";
const IN_REVIEW = "factory:in-review";
const DONE = "DONE: PR https://github.com/acme/x/pull/1; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only";

/** Waits until `check` is true, polling every 50 ms; fails after `ms`. */
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Calls the UI's API at `url` (the `UI:` line's) with its token. */
async function api(url: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  const base = new URL(url);
  const token = url.split("#token=")[1]!;
  const res = await fetch(`${base.origin}${path}`, {
    method,
    headers: { "X-Shipit-Token": token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe("saved settings apply without a restart", () => {
  let h: Harness;
  let file: string;
  let release: string;
  beforeEach(() => {
    h = createHarness();
    file = join(h.home, ".shipit", "shipit.yml");
    release = join(h.root, "release");
    mkdirSync(release);
    h.setClaude({ holdUntil: join(release, "{issue}"), result: DONE });
  });
  afterEach(() => h.cleanup());

  /** The issue numbers of each fake claude run so far, in start order. */
  const started = () => h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!.match(/^\/buildkit #(\d+)/)![1]);
  const releaseAll = (ns: number[]) => ns.forEach((n) => writeFileSync(join(release, String(n)), ""));
  /** `gh issue list` calls so far: each poll makes several. */
  const lists = () => h.calls("gh").filter((c) => c.argv[0] === "issue" && c.argv[1] === "list").length;
  const labels = (n: number) => h.issues().find((i) => i.number === n)!.labels;

  it("F5.4: a saved higher concurrency claims one more on the next poll and leaves the running run alone", async () => {
    h.writeConfig(`pollIntervalSeconds: 0.2\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    h.setIssues([
      { repo: "acme/widget", number: 1, title: "one", createdAt: "2026-12-01T00:00:00Z", labels: [READY] },
      { repo: "acme/widget", number: 2, title: "two", createdAt: "2026-12-02T00:00:00Z", labels: [READY] },
      { repo: "acme/widget", number: 3, title: "three", createdAt: "2026-12-03T00:00:00Z", labels: [READY] },
    ]);
    const factory = h.start(["start", "--max-polls", "200"], { timeoutMs: 60_000 });
    try {
      const url = await factory.ui;
      await until("the first run", () => started().length === 1);
      expect(started()).toEqual(["1"]);
      // A few polls at concurrency 1: still one run.
      const before = lists();
      await until("two more polls", () => lists() >= before + 6);
      expect(started()).toEqual(["1"]);

      const settings = await api(url, "GET", "/api/settings");
      expect(settings.status).toBe(200);
      const put = await api(url, "PUT", "/api/settings", { ...(settings.body as object), concurrency: 2 });
      expect(put.status).toBe(204);

      // The next poll claims one more, the oldest waiting; #1 keeps running in its one process.
      await until("a second run", () => started().length === 2);
      expect(started()).toEqual(["1", "2"]);
      const after = lists();
      await until("two more polls", () => lists() >= after + 6);
      expect(started()).toEqual(["1", "2"]);
      expect(labels(1)).toEqual([BUILDING]);
      expect(labels(3)).toEqual([READY]);
      expect(h.claudePeak()).toBe(2);
    } finally {
      releaseAll([1, 2, 3]);
      await factory.stop();
    }
  }, 60_000);

  it("F5.6: a hand edit applies its settings, logs once that labels need a restart, and keeps the old label", async () => {
    h.writeConfig(`pollIntervalSeconds: 0.2\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    h.setIssues([
      { repo: "acme/widget", number: 1, title: "one", createdAt: "2026-12-01T00:00:00Z", labels: [READY] },
      { repo: "acme/widget", number: 2, title: "two", createdAt: "2026-12-02T00:00:00Z", labels: [READY] },
    ]);
    const factory = h.start(["start", "--max-polls", "200"], { timeoutMs: 60_000 });
    try {
      await factory.ui;
      await until("the first run", () => started().length === 1);

      // The owner raises concurrency and renames the ready label by hand.
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace("concurrency: 1", "concurrency: 2") + "labels:\n  ready: factory:go\n");
      await factory.waitFor(/^labels changed: restart to apply$/m);

      // Concurrency applied: #2 starts, claimed by the old ready label, which is the one it loses.
      await until("a second run", () => started().length === 2);
      expect(started()).toEqual(["1", "2"]);
      expect(labels(2)).toEqual([BUILDING]);
      const edits = h.calls("gh").filter((c) => c.argv[1] === "edit" && c.argv[2] === "2");
      expect(edits.map((c) => c.argv.join(" ")).join("\n")).toContain(`--remove-label ${READY}`);

      // Once: more polls of the same file log nothing more.
      const before = lists();
      await until("three more polls", () => lists() >= before + 9);
      releaseAll([1, 2]);
      const out = await factory.stop();
      expect(out.stdout.match(/^labels changed: restart to apply$/gm)).toHaveLength(1);
      expect(out.stdout).not.toMatch(/concurrency changed/);
    } finally {
      releaseAll([1, 2]);
      await factory.stop();
    }
  }, 60_000);

  it("F5.5: removing or moving a repo with an in-review issue answers 400, saves nothing else, and leaves the file as it was", async () => {
    const beta = h.addRepo("beta", sdlcFiles());
    h.writeConfig(`pollIntervalSeconds: 0.2\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n  - github: acme/beta\n    path: ${beta}\n`);
    // Closed while its PR is still open: the graph no longer shows it, but it keeps the label, and cleanup will act on it.
    h.setIssues([{
      repo: "acme/beta", number: 5, title: "in review", createdAt: "2026-12-01T00:00:00Z", labels: [IN_REVIEW],
      state: "CLOSED", prs: [{ url: "https://github.com/acme/beta/pull/6", state: "OPEN" }],
    }]);
    const factory = h.start(["start", "--max-polls", "200"], { timeoutMs: 60_000 });
    try {
      const url = await factory.ui;
      // Two polls have listed beta's in-review issues, closed ones included.
      const reads = () => h.calls("gh").filter((c) => c.argv.includes("acme/beta") && c.argv.includes(IN_REVIEW) && c.argv.includes("all")).length;
      await until("two polls", () => reads() >= 2);
      const settings = (await api(url, "GET", "/api/settings")).body as { concurrency: number; repos: { github: string; path: string }[] };
      const before = readFileSync(file, "utf8");
      const message = "acme/beta has running or in-review issues; change it when they're done";

      // With another change in the same save: it isn't written either.
      const removed = await api(url, "PUT", "/api/settings", { ...settings, concurrency: 5, repos: settings.repos.filter((r) => r.github !== "acme/beta") });
      expect(removed.status).toBe(400);
      expect(removed.body).toEqual({ errors: [{ path: "repos", message }] });
      expect(readFileSync(file, "utf8")).toBe(before);

      const moved = await api(url, "PUT", "/api/settings", { ...settings, concurrency: 5, repos: settings.repos.map((r) => (r.github === "acme/beta" ? { ...r, path: h.repo } : r)) });
      expect(moved.status).toBe(400);
      expect(moved.body).toEqual({ errors: [{ path: "repos[1].path", message }] });
      expect(readFileSync(file, "utf8")).toBe(before);

      // The other repo isn't busy: removing it saves.
      const other = await api(url, "PUT", "/api/settings", { ...settings, repos: settings.repos.filter((r) => r.github !== "acme/widget") });
      expect(other.status).toBe(204);
    } finally {
      await factory.stop();
    }
  }, 60_000);
});
