// Slice 2 (#76): clear messages when the UI can't start. F1.5: a UI port in use stops `start`
// before it claims anything. F1.8: without a built UI, `start` says so, serves the API but no page,
// and keeps polling.
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const DONE = "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only";

/** A server on 127.0.0.1 holding a free port until closed. */
function holdPort(): Promise<{ port: number; server: Server }> {
  return new Promise((resolve, reject) => {
    const server = createServer().listen(0, "127.0.0.1", () => resolve({ port: (server.address() as { port: number }).port, server })).on("error", reject);
  });
}

async function freePort(): Promise<number> {
  const { port, server } = await holdPort();
  await new Promise((r) => server.close(r));
  return port;
}

/** The status code of a GET with no token. */
function status(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    request(url, (res) => { res.resume(); resolve(res.statusCode!); }).on("error", reject).end();
  });
}

describe("start tells the owner when the UI can't start", () => {
  let h: Harness;
  let held: Server | undefined;
  afterEach(async () => {
    if (held) await new Promise((r) => held!.close(r));
    held = undefined;
    h.cleanup();
  });

  it("F1.5: with ui.port held by another server, exits 1 with the message and claims nothing", async () => {
    h = createHarness();
    const { port, server } = await holdPort();
    held = server;
    h.writeConfig(`pollIntervalSeconds: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`, { uiPort: port });
    h.setIssues([{ repo: "acme/widget", number: 5, title: "Ready to build", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:ready"] }]);
    h.setClaude({ result: DONE });

    const out = h.run(["start", "--max-polls", "1"]);

    expect(out.code).toBe(1);
    expect(out.stderr.trim()).toBe(`UI port ${port} is in use; set ui.port in shipit.yml`);
    expect(out.stdout).not.toMatch(/^UI: /m);
    // Nothing claimed or run: the issue keeps its label and no gh or claude command ran.
    expect(h.issues().find((i) => i.number === 5)?.labels).toEqual(["factory:ready"]);
    expect(h.calls("gh")).toEqual([]);
    expect(h.calls("claude")).toEqual([]);
    // The one-factory lock (the status file) is released, so a later start isn't refused as already running.
    expect(existsSync(join(h.home, ".shipit", "status.json"))).toBe(false);
  });

  it("F1.8: without ui/dist, prints how to build it instead of the UI line, serves the API but no page, and keeps polling", async () => {
    h = createHarness({ uiBuilt: false });
    const port = await freePort();
    h.writeConfig(`pollIntervalSeconds: 0.5\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`, { uiPort: port });
    h.setIssues([{ repo: "acme/widget", number: 5, title: "Ready to build", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:ready"] }]);
    h.setClaude({ result: DONE });

    const factory = h.start(["start"], { timeoutMs: 55_000 });
    try {
      await factory.waitFor(/^UI not built: run npm install in factory\/$/);
      // The API listens and still checks the token; there is no page.
      expect(await status(`http://127.0.0.1:${port}/api/state`)).toBe(401);
      expect(await status(`http://127.0.0.1:${port}/`)).toBe(404);
      // Polls go on: the ready issue is built, and polls after it keep writing the status file.
      await expect.poll(() => h.calls("claude").length, { timeout: 15_000 }).toBe(1);
      const statusFile = join(h.home, ".shipit", "status.json");
      const lastPoll = () => (existsSync(statusFile) ? (JSON.parse(readFileSync(statusFile, "utf8")) as { lastPollAt: string | null }).lastPollAt : null);
      const polls = new Set<string>();
      await expect.poll(() => { const at = lastPoll(); if (at !== null) polls.add(at); return polls.size; }, { timeout: 25_000 }).toBeGreaterThanOrEqual(3);
    } finally {
      await factory.stop();
    }
    expect((await factory).stdout).not.toMatch(/^UI: /m);
  }, 60_000); // several polls, which take seconds each when the machine is busy
});
