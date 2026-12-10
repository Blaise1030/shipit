// Terminal slice 3 (#102): worktree folders, build refusal and the session's hold on its worktree (F2.3, F2.8).
// The real CLI runs against the fake gh and claude; the Terminal sessions use the real node-pty and the harness's
// interactive fake claude. The idle kill (F2.6b) is proved at unit level with an injected clock: the real CLI can't
// take one, and a 30-minute wait is not acceptable.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createHarness, type Harness } from "./harness/index.ts";

const DONE = "DONE: PR https://github.com/acme/widget/pull/9; e2e x; review passes 1; fixed/rejected 0/0; shared seams none; demo n/a; deploy merge only";

describe("Terminal sessions and worktrees", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  const wt = (n: number) => join(h.home, ".shipit", "worktrees", "acme-widget", `issue-${n}`);
  const config = () => h.writeConfig(`pollIntervalSeconds: 1\nconcurrency: 2\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);

  function api(url: string) {
    const origin = new URL(url).origin;
    const token = url.slice(url.indexOf("#token=") + "#token=".length);
    return {
      origin,
      post: (body: unknown) => fetch(`${origin}/api/terminal`, { method: "POST", headers: { "X-Shipit-Token": token, "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      /** Opens the session `id` and waits until its claude says it is ready. */
      async open(id: string): Promise<WebSocket> {
        const ws = new WebSocket(`${origin.replace("http", "ws")}/api/terminal/${id}`, { origin });
        await new Promise<void>((resolve, reject) => { ws.once("open", () => { ws.send(JSON.stringify({ type: "auth", token, cols: 80, rows: 24 })); resolve(); }); ws.once("error", reject); });
        await new Promise<void>((resolve) => ws.on("message", (d, binary) => { if (!binary && d.toString().includes("ready")) resolve(); }));
        return ws;
      },
    };
  }

  it("F2.3: Start in a worktree whose issue is running is refused with 422 and starts nothing; F2.1b: another worktree starts with the chosen model, and a model that isn't a name gets 400", async () => {
    config();
    h.exec("git", ["worktree", "add", "-q", "--detach", wt(7), "main"]);
    h.setIssues([{ repo: "acme/widget", number: 5, title: "Build me", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:ready"] }]);
    const release = join(h.root, "release-5");
    h.setClaude({ result: DONE, holdUntil: release }, 5);
    const factory = h.start(["start"]);
    try {
      const t = api(await factory.ui);
      await factory.waitFor(/acme\/widget#5 running in/);
      const refused = await t.post({ folder: wt(5) });
      expect(refused.status).toBe(422);
      expect(await refused.json()).toEqual({ error: "a build is running in this worktree" });

      // The idle worktree takes the model as a full ID; a flag-shaped name never reaches argv.
      expect((await t.post({ folder: wt(7), model: "--evil" })).status).toBe(400);
      const ok = await t.post({ folder: wt(7), model: "claude-opus-5-5" });
      expect(ok.status).toBe(200);
      const ws = await t.open(((await ok.json()) as { id: string }).id);
      await vi.waitFor(() => expect(h.claudeSessions()).toHaveLength(1)); // the server says ready as it spawns; the fake records a moment later
      const [session] = h.claudeSessions();
      expect(session!.argv).toEqual(["--model", "claude-opus-5-5"]);
      expect(session!.cwd).toBe(wt(7));
      expect(h.claudeSessions()).toHaveLength(1); // nothing started for the refused and the bad requests
      ws.close();
    } finally {
      writeFileSync(release, ""); // lets the held build end, so the factory can stop
      await factory.stop();
    }
  }, 60_000);

  it("F2.8: with a session open in a worktree, a ready issue for it isn't claimed and its merged PR's cleanup keeps the folder; both go on once the session ends", async () => {
    config();
    h.exec("git", ["worktree", "add", "-q", "--detach", wt(7), "main"]);
    h.exec("git", ["worktree", "add", "-q", "--detach", wt(8), "main"]);
    // No issue yet, so the first poll has nothing to do before the sessions are open.
    h.setIssues([]);
    h.setClaude({ result: DONE });
    const factory = h.start(["start"]);
    const sockets: WebSocket[] = [];
    try {
      const t = api(await factory.ui);
      for (const n of [7, 8]) {
        const res = await t.post({ folder: wt(n) });
        expect(res.status, `folder ${n}`).toBe(200);
        sockets.push(await t.open(((await res.json()) as { id: string }).id));
      }
      // Both sessions are open; now the issues appear. The control issue (9) has no session, so it is claimed, and
      // cleanup runs before the claim step in a poll, so the poll that claims 9 has already passed over 7 and 8.
      h.setIssues([
        { repo: "acme/widget", number: 7, title: "Ready, held", createdAt: "2026-12-01T00:00:00Z", labels: ["factory:ready"] },
        { repo: "acme/widget", number: 8, title: "Merged, held", state: "CLOSED", createdAt: "2026-12-02T00:00:00Z", labels: ["factory:in-review"], prs: [{ url: "https://github.com/acme/widget/pull/21", state: "MERGED" }] },
        { repo: "acme/widget", number: 9, title: "Control", createdAt: "2026-12-03T00:00:00Z", labels: ["factory:ready"] },
      ]);
      await vi.waitFor(() => expect(h.issues().find((i) => i.number === 9)!.labels).not.toContain("factory:ready"), { timeout: 20_000, interval: 100 });
      const [seven, eight] = h.issues();
      expect(seven!.labels).toEqual(["factory:ready"]);
      expect(eight!.labels).toEqual(["factory:in-review"]);
      expect(existsSync(wt(8))).toBe(true);

      for (const ws of sockets) ws.close();
      await vi.waitFor(() => expect(existsSync(wt(8))).toBe(false), { timeout: 20_000, interval: 100 });
      await vi.waitFor(() => expect(h.issues().find((i) => i.number === 7)!.labels).not.toContain("factory:ready"), { timeout: 20_000, interval: 100 });
    } finally {
      for (const ws of sockets) ws.terminate();
      await factory.stop();
    }
  }, 90_000);
});
