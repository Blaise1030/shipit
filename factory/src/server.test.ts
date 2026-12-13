import { execFileSync } from "node:child_process";
import { createServer, request as httpRequest } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import type { State } from "./graph.ts";
import { createFactory, type Factory } from "./poll.ts";
import { newToken, startServer, uiLine, uiUrl } from "./server.ts";
import { noteLabelled } from "./settings.ts";
import { attachStatus, claimStatus, writeStatus } from "./status.ts";

const TOKEN = "ab".repeat(32);

/** GitHub with one request, #7, counting every call the factory makes. */
function countingGitHub(): { github: GitHub; calls: () => number } {
  let n = 0;
  const base: Partial<GitHub> = {
    issuesWithLabel: async (repo, label) =>
      label === DEFAULT_LABELS.spec ? [{ number: 7, title: "Dark mode", body: "", createdAt: "2026-12-01T00:00:00Z", labels: [label, DEFAULT_LABELS.awaitingApproval] }] : [],
    subIssues: async () => [],
    labelActor: async () => null,
    issue: async (_repo, n) => ({ number: n, title: "Dark mode", body: "", createdAt: "2026-12-01T00:00:00Z", labels: [DEFAULT_LABELS.spec, DEFAULT_LABELS.awaitingApproval], state: "OPEN" as const }),
    setLabels: async () => {},
  };
  const github = new Proxy(base, {
    get(target, key: string) {
      return async (...args: unknown[]) => {
        n++;
        const fn = target[key as keyof GitHub] as ((...a: unknown[]) => Promise<unknown>) | undefined;
        if (!fn) throw new Error(`unexpected gh call ${key}`);
        return fn(...args);
      };
    },
  }) as GitHub;
  return { github, calls: () => n };
}

function config(): FactoryConfig {
  return {
    pollIntervalSeconds: 60, concurrency: 1, runTimeoutMinutes: 90, worktreeRoot: "/wt", logDir: "/logs",
    models: {}, labels: DEFAULT_LABELS, allowedTools: ["Read"], ui: { port: 0 },
    repos: [{ github: "acme/widget", path: "/src/widget" }],
  };
}

function factory(github: GitHub): Factory {
  return createFactory(config(), {
    github, startRun: () => { throw new Error("no runs"); }, fetchDefaultTip: async () => "abc", readAtCommit: async () => null,
    ensureWorktree: async () => "created", log: () => {}, warn: () => {},
  });
}

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; body: string }

/** One request to the server, with exactly the headers given (Node adds Host unless `host` sets it), and `send` as its body. */
function get(port: number, path: string, headers: Record<string, string> = {}, method = "GET", send?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers, setHost: !("Host" in headers) }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (c: string) => { body += c; }).on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject).end(send);
  });
}

/** Whether a TCP connection to `host:port` opens within a second (an address that drops it never answers). */
function connects(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect({ host, port, timeout: 1000 });
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("timeout", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(false));
  });
}

describe("the UI server", () => {
  let dir: string;
  let uiDir: string;
  let close: (() => Promise<void>) | undefined;
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "shipit-server-")));
    uiDir = join(dir, "dist");
    mkdirSync(join(uiDir, "assets"), { recursive: true });
    writeFileSync(join(uiDir, "index.html"), "<!doctype html><title>shipit factory</title>");
    writeFileSync(join(uiDir, "assets", "app.js"), "console.log(1)");
    writeFileSync(join(dir, "secret.txt"), "not served");
  });
  afterEach(async () => {
    await close?.();
    close = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  async function serve(f: Factory, token = TOKEN): Promise<number> {
    const s = await startServer(f, { port: 0, token, uiDir });
    close = s.close;
    return s.port;
  }

  it("F1.1: a new 32-byte hex token each start; serves the built UI on 127.0.0.1 at the URL start prints", async () => {
    const a = newToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(newToken()).not.toBe(a);
    expect(uiUrl(4870, a)).toBe(`http://127.0.0.1:4870/#token=${a}`);

    const port = await serve(factory(countingGitHub().github));
    const page = await get(port, "/");
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);
    expect(page.body).toContain("<title>shipit factory</title>");
    const js = await get(port, "/assets/app.js");
    expect(js.status).toBe(200);
    expect(js.headers["content-type"]).toMatch(/^text\/javascript/);
    // Nothing outside the built UI.
    expect((await get(port, "/../secret.txt")).status).toBe(404);
    expect((await get(port, "/%2e%2e/secret.txt")).status).toBe(404);
    expect((await get(port, "/missing.js")).status).toBe(404);
  });

  it("F1.2: listens on 127.0.0.1 only, so no other address reaches it", async () => {
    const port = await serve(factory(countingGitHub().github));
    expect(await connects("127.0.0.1", port)).toBe(true);
    // 127.0.0.2 is loopback on Linux too, so it tells 127.0.0.1 from 0.0.0.0 even on a machine with no other interface.
    const others = ["::1", "127.0.0.2", ...Object.values(networkInterfaces()).flat().filter((i) => i && !i.internal).map((i) => i!.address)];
    const reached = await Promise.all(others.map(async (address) => [address, await connects(address, port)] as const));
    expect(reached.filter(([, ok]) => ok)).toEqual([]);
  });

  it("keeps serving when a UI file can't be read (a rebuild of dist while the page loads)", async () => {
    const port = await serve(factory(countingGitHub().github));
    // stat sees the file; opening it fails, as when vite empties dist between the two.
    chmodSync(join(uiDir, "assets", "app.js"), 0o000);
    await get(port, "/assets/app.js").catch(() => null);
    expect((await get(port, "/")).status).toBe(200);
  });

  it("F1.5: on a port already in use, fails with what to do and leaves the other server alone", async () => {
    const other = createServer((_req, res) => res.end("other")).listen(0, "127.0.0.1");
    await new Promise((r) => other.once("listening", r));
    const port = (other.address() as AddressInfo).port;
    try {
      await expect(startServer(factory(countingGitHub().github), { port, token: TOKEN, uiDir })).rejects.toThrow(
        new Error(`UI port ${port} is in use; set ui.port in shipit.yml`),
      );
      expect((await get(port, "/")).body).toBe("other");
    } finally {
      await new Promise((r) => other.close(r));
    }
  });

  it("F1.8: without a built UI, start's line says how to build it; the API still answers and there is no page", async () => {
    expect(uiLine(4870, TOKEN, uiDir)).toBe(`UI: http://127.0.0.1:4870/#token=${TOKEN}`);
    rmSync(uiDir, { recursive: true });
    expect(uiLine(4870, TOKEN, uiDir)).toBe("UI not built: run npm install in factory/");

    const port = await serve(factory(countingGitHub().github));
    expect((await get(port, "/api/state", { "X-Shipit-Token": TOKEN })).status).toBe(200);
    expect((await get(port, "/")).status).toBe(404);
  });

  it("F1.3: answers 401 to an /api/ request without the token or with another one, and does nothing", async () => {
    const { github, calls } = countingGitHub();
    const port = await serve(factory(github));
    expect((await get(port, "/api/state")).status).toBe(401);
    expect((await get(port, "/api/state", { "X-Shipit-Token": "cd".repeat(32) })).status).toBe(401);
    expect((await get(port, "/api/state", { "X-Shipit-Token": TOKEN.slice(0, 10) })).status).toBe(401);
    expect((await get(port, "/api/requests", {}, "POST")).status).toBe(401);
    const denied = await get(port, "/api/state");
    expect(denied.body).not.toContain("etag");
    expect(calls()).toBe(0);
    expect((await get(port, "/api/state", { "X-Shipit-Token": TOKEN })).status).toBe(200);
  });

  it("F1.4: answers 403 to a Host other than 127.0.0.1 or localhost on its port, or a foreign Origin, even with the token", async () => {
    const port = await serve(factory(countingGitHub().github));
    const t = { "X-Shipit-Token": TOKEN };
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
      expect((await get(port, "/api/state", { ...t, Host: host })).status, host).toBe(200);
      expect((await get(port, "/", { Host: host })).status, host).toBe(200);
    }
    // DNS rebinding: another name, or the right name on another port.
    for (const host of ["evil.test", `evil.test:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`, `localhost.evil.test:${port}`]) {
      expect((await get(port, "/api/state", { ...t, Host: host })).status, host).toBe(403);
      expect((await get(port, "/", { Host: host })).status, host).toBe(403);
    }
    for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`]) {
      expect((await get(port, "/api/state", { ...t, Origin: origin })).status, origin).toBe(200);
    }
    // A cross-site request, even one that got hold of the token.
    for (const origin of ["http://evil.test", `https://127.0.0.1:${port}`, `http://127.0.0.1:${port + 1}`, "null"]) {
      expect((await get(port, "/api/state", { ...t, Origin: origin })).status, origin).toBe(403);
    }
    // Checked before the token: no hint whether a token is right.
    expect((await get(port, "/api/state", { Origin: "http://evil.test" })).status).toBe(403);
    // The page too, and a request with no Host at all.
    expect((await get(port, "/", { Origin: "http://evil.test" })).status).toBe(403);
    expect((await get(port, "/", { Host: "" })).status).toBe(403);
  });

  it("F6.1: GET /api/state answers the state the last poll built, from memory, with its ETag, and runs no gh command", async () => {
    const { github, calls } = countingGitHub();
    const f = factory(github);
    const port = await serve(f);
    const t = { "X-Shipit-Token": TOKEN };

    // Before the first poll: no rows yet.
    const empty = await get(port, "/api/state", t);
    expect(empty.status).toBe(200);
    expect(JSON.parse(empty.body)).toMatchObject({ lastPollAt: null, repos: ["acme/widget"], rows: [] });

    const claim = claimStatus(join(dir, "status.json"), { pid: 1, alive: () => false });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await writeStatus(f);
    const polled = calls();
    expect(polled).toBeGreaterThan(0);

    for (let i = 0; i < 3; i++) {
      const res = await get(port, "/api/state", t);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/^application\/json/);
      expect(res.headers["cache-control"]).toBe("no-store");
      const state = JSON.parse(res.body) as State;
      expect(res.headers.etag).toBe(`"${state.etag}"`);
      expect(state.rows.map((r) => [r.issue, r.nodes.map((n) => `${n.kind}:${n.state}`)])).toEqual([[7, ["request:done", "spec:yourTurn", "plan:next"]]]);
    }
    expect(calls()).toBe(polled);
    // Unknown API routes and methods.
    expect((await get(port, "/api/actions", t)).status).toBe(405);
    expect((await get(port, "/api/nope", t)).status).toBe(404);
    expect((await get(port, "/api/state", t, "DELETE")).status).toBe(405);
  });

  it("F6.2: GET /api/state with the ETag it last got answers 304 with no body while the state is unchanged, and 200 once it changes", async () => {
    const { github } = countingGitHub();
    const f = factory(github);
    const port = await serve(f);
    const t = { "X-Shipit-Token": TOKEN };
    const claim = claimStatus(join(dir, "status.json"), { pid: 1, alive: () => false });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await writeStatus(f);

    const first = await get(port, "/api/state", t);
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^"[0-9a-f]+"$/);

    const same = await get(port, "/api/state", { ...t, "If-None-Match": etag });
    expect(same.status).toBe(304);
    expect(same.body).toBe("");
    expect(same.headers.etag).toBe(etag);
    // Another etag, or none, gets the full state.
    const other = await get(port, "/api/state", { ...t, "If-None-Match": '"0000"' });
    expect(other.status).toBe(200);
    expect(JSON.parse(other.body)).toEqual(JSON.parse(first.body));
    // The token is still checked first.
    expect((await get(port, "/api/state", { "If-None-Match": etag })).status).toBe(401);

    // The next poll builds a new state (a new lastPollAt): the old etag now gets 200 and the new one.
    await new Promise((r) => setTimeout(r, 5));
    await writeStatus(f);
    const changed = await get(port, "/api/state", { ...t, "If-None-Match": etag });
    expect(changed.status).toBe(200);
    expect(changed.headers.etag).not.toBe(etag);
    expect(JSON.parse(changed.body)).toMatchObject({ rows: [{ issue: 7 }] });
  });

  it("images: POST /api/requests takes a body up to 36 MB (5 images of 5 MB in base64), other routes keep 256 KB", async () => {
    const { github, calls } = countingGitHub();
    const port = await serve(factory(github));
    // Each on its own connection: the server stops reading a body that's too big, so that connection is done.
    const t = { "X-Shipit-Token": TOKEN, "Content-Type": "application/json", Connection: "close" };
    const request = (data: string) => JSON.stringify({ repo: "acme/widget", title: "T", text: "x", images: [{ name: "x.svg", data }] });
    // 2 MB reaches the image checks (400 naming the image), not the size limit; nothing reaches GitHub.
    const checked = await get(port, "/api/requests", t, "POST", request(Buffer.alloc(1_500_000, 0x20).toString("base64")));
    expect(checked.status).toBe(400);
    expect(JSON.parse(checked.body)).toEqual({ error: "x.svg: not a PNG, JPEG, GIF or WebP image" });
    // Just under 36 MB reaches the checks too.
    expect((await get(port, "/api/requests", t, "POST", request("A".repeat(36 * 1024 * 1024 - 1024)))).status).toBe(400);
    // Over it, the server answers 413 and stops reading, so the client may see the reset before the answer.
    const over = await get(port, "/api/requests", t, "POST", request("A".repeat(37 * 1024 * 1024))).then((r) => r.status, (err: Error) => err.message);
    expect([413, "read ECONNRESET", "write EPIPE"]).toContain(over);
    expect((await get(port, "/api/actions", t, "POST", JSON.stringify({ repo: "acme/widget", issue: 7, action: "answer", text: "x".repeat(300_000) }))).status).toBe(413);
    expect(calls()).toBe(0);
  }, 30_000);

  it("images F1.1: the page may show the form's thumbnails as data: images, and nothing else changes", async () => {
    const port = await serve(factory(countingGitHub().github));
    const csp = String((await get(port, "/")).headers["content-security-policy"]);
    expect(csp.split(";").map((d) => d.trim())).toContain("img-src 'self' data:");
    expect(csp).toContain("default-src 'self';");
  });

  it("POST /api/actions: behind the token, Host and Origin checks; JSON only; answers what the action did, and the next state shows it pending", async () => {
    const { github, calls } = countingGitHub();
    const f = factory(github);
    const port = await serve(f);
    const claim = claimStatus(join(dir, "status.json"), { pid: 1, alive: () => false });
    if (!claim.ok) throw new Error("claim failed");
    attachStatus(f, claim.holder);
    await writeStatus(f);
    const polled = calls();
    const t = { "X-Shipit-Token": TOKEN, "Content-Type": "application/json" };
    const approve = JSON.stringify({ repo: "acme/widget", issue: 7, action: "approve" });
    const post = (headers: Record<string, string>, body = approve) => get(port, "/api/actions", headers, "POST", body);

    // F1.3, F1.4: no token, another site's page, or another Host gets nowhere near GitHub.
    expect((await post({ "Content-Type": "application/json" })).status).toBe(401);
    expect((await post({ ...t, Origin: "http://evil.test" })).status).toBe(403);
    expect((await post({ ...t, Host: "evil.test" })).status).toBe(403);
    // Only JSON, of a sensible size: a form post can't be one.
    expect((await post({ ...t, "Content-Type": "text/plain" })).status).toBe(415);
    expect((await post({ ...t, "Content-Type": "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await post(t, "{not json")).status).toBe(400);
    expect((await post(t, JSON.stringify({ repo: "acme/widget", issue: 7, action: "requestChanges", text: "x".repeat(300_000) }))).status).toBe(413);
    expect(calls()).toBe(polled);

    const ok = await post({ ...t, "Content-Type": "application/json; charset=utf-8" });
    expect(ok.status).toBe(204);
    const state = JSON.parse((await get(port, "/api/state", { "X-Shipit-Token": TOKEN })).body) as State;
    expect(state.rows[0]!.nodes.find((n) => n.kind === "spec")).toMatchObject({ state: "pending", pending: "approve" });

    // A 400 carries its reason as JSON.
    const bad = await post(t, JSON.stringify({ repo: "acme/widget", issue: 7, action: "requestChanges", text: " " }));
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body)).toEqual({ error: expect.stringMatching(/^text/) });
  });

  it("POST /api/requests: behind the token, Host and Origin checks; JSON only; a bad body is a 400 naming its field and reaches no gh", async () => {
    const { github, calls } = countingGitHub();
    const port = await serve(factory(github));
    const t = { "X-Shipit-Token": TOKEN, "Content-Type": "application/json" };
    const body = JSON.stringify({ repo: "acme/widget", title: "T", text: "x", buildModel: "gpt-5" });
    const post = (headers: Record<string, string>, send = body) => get(port, "/api/requests", headers, "POST", send);
    expect((await post({ "Content-Type": "application/json" })).status).toBe(401);
    expect((await post({ ...t, Origin: "http://evil.test" })).status).toBe(403);
    expect((await post({ ...t, "Content-Type": "text/plain" })).status).toBe(415);
    expect((await get(port, "/api/requests", { "X-Shipit-Token": TOKEN })).status).toBe(405);
    const refused = await post(t);
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.body)).toEqual({ error: expect.stringMatching(/^buildModel: /) });
    expect(calls()).toBe(0);
    // An empty title is a 400 naming title, and a repo submitRequest refuses is a 422 with its reason; neither reaches gh.
    const noTitle = await post(t, JSON.stringify({ repo: "acme/widget", title: " ", text: "x" }));
    expect([noTitle.status, JSON.parse(noTitle.body)]).toEqual([400, { error: expect.stringMatching(/^title: /) }]);
    const unknown = await post(t, JSON.stringify({ repo: "acme/other", title: "T", text: "x" }));
    expect([unknown.status, JSON.parse(unknown.body)]).toEqual([422, { error: "acme/other isn't in shipit.yml" }]);
    expect(calls()).toBe(0);
  });

  it("GET and PUT /api/settings: read shipit.yml's settings and nothing else (F5.1, F5.7), save them (F5.2), refuse invalid ones by field path (F5.3), behind every check, with no gh", async () => {
    const { github, calls } = countingGitHub();
    const f = factory(github);
    const file = join(dir, "shipit.yml");
    const yaml = `# queue\nconcurrency: 2 # low\nlabels:\n  ready: factory:go\nworktreeRoot: /wt\nallowedTools: [Read]\nui:\n  port: 0\nrepos:\n  - github: acme/widget\n    path: ${dir}\n`;
    writeFileSync(file, yaml);
    f.configPath = file;
    const port = await serve(f);
    const t = { "X-Shipit-Token": TOKEN };
    const j = { ...t, "Content-Type": "application/json" };
    const put = (headers: Record<string, string>, body: unknown) => get(port, "/api/settings", headers, "PUT", typeof body === "string" ? body : JSON.stringify(body));

    const read = await get(port, "/api/settings", t);
    expect(read.status).toBe(200);
    expect(read.headers["cache-control"]).toBe("no-store");
    const settings = JSON.parse(read.body);
    expect(settings).toEqual({ concurrency: 2, pollIntervalSeconds: 60, runTimeoutMinutes: 90, models: {}, repos: [{ github: "acme/widget", path: dir }] });

    // F1.3, F1.4 and the body checks: nothing reaches the file.
    expect((await put({ "Content-Type": "application/json" }, { ...settings, concurrency: 1 })).status).toBe(401);
    expect((await put({ ...j, Origin: "http://evil.test" }, { ...settings, concurrency: 1 })).status).toBe(403);
    expect((await put({ ...j, Host: "evil.test" }, { ...settings, concurrency: 1 })).status).toBe(403);
    expect((await put({ ...t, "Content-Type": "text/plain" }, { ...settings, concurrency: 1 })).status).toBe(415);
    expect((await put(j, "{not json")).status).toBe(400);
    expect((await put(j, { ...settings, concurrency: 1, pad: "x".repeat(300_000) })).status).toBe(413);
    expect(readFileSync(file, "utf8")).toBe(yaml);

    // F5.3: 400 with each error by field path; the file is unchanged.
    const bad = await put(j, { ...settings, concurrency: 0, labels: { ready: "x" } });
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body)).toEqual({ errors: [{ path: "labels", message: "not a setting" }] });
    const zero = await put(j, { ...settings, concurrency: 0 });
    expect(zero.status).toBe(400);
    expect(JSON.parse(zero.body)).toEqual({ errors: [{ path: "concurrency", message: "must be a whole number greater than 0" }] });
    expect(readFileSync(file, "utf8")).toBe(yaml);

    // F5.2: 204, and only the changed value is written.
    expect((await put(j, { ...settings, concurrency: 1 })).status).toBe(204);
    expect(readFileSync(file, "utf8")).toBe(yaml.replace("concurrency: 2 #", "concurrency: 1 #"));
    expect(JSON.parse((await get(port, "/api/settings", t)).body).concurrency).toBe(1);
    expect((await get(port, "/api/settings", t, "POST")).status).toBe(405);
    expect(calls()).toBe(0);
  });

  it("F4.1a, F4.3: GET /api/github/repos, GET /api/repos and POST /api/repos need the token and pass the Host and Origin checks; GET /api/state and GET /api/repos run no gh", async () => {
    const { github, calls } = countingGitHub();
    const asked: string[] = [];
    // The routes that do run gh, as the spec names them: listing owners and repos, and viewing one.
    const f = factory(github);
    f.catalog = {
      listOwners: async () => (asked.push("listOwners"), ["me"]),
      listRepos: async () => (asked.push("listRepos"), []),
      repoExists: async () => (asked.push("repoExists"), false),
    };
    const file = join(dir, "shipit.yml");
    writeFileSync(file, `repos:\n  - github: acme/widget\n    path: ${dir}\n`);
    f.configPath = file;
    const port = await serve(f);
    const t = { "X-Shipit-Token": TOKEN };
    const j = { ...t, "Content-Type": "application/json" };
    const body = JSON.stringify({ github: "acme/other", path: dir });
    const routes: [string, string, string?][] = [["GET", "/api/github/repos"], ["GET", "/api/repos"], ["POST", "/api/repos", body]];

    for (const [method, path, send] of routes) {
      const at = `${method} ${path}`;
      expect((await get(port, path, { "Content-Type": "application/json" }, method, send)).status, `${at} without the token`).toBe(401);
      expect((await get(port, path, { ...j, "X-Shipit-Token": "00".repeat(32) }, method, send)).status, `${at} with another token`).toBe(401);
      expect((await get(port, path, { ...j, Origin: "http://evil.test" }, method, send)).status, `${at} from another origin`).toBe(403);
      expect((await get(port, path, { ...j, Host: "evil.test" }, method, send)).status, `${at} for another host`).toBe(403);
    }
    // None of the refused requests reached gh or the file.
    expect(asked).toEqual([]);
    expect(readFileSync(file, "utf8")).not.toContain("acme/other");

    // With the token they answer; GET /api/repos and GET /api/state run no gh command (F4.3).
    const repos = await get(port, "/api/repos", t);
    expect(repos.status).toBe(200);
    expect(JSON.parse(repos.body)).toEqual([{ github: "acme/widget", path: dir, state: null, live: true }]);
    expect((await get(port, "/api/state", t)).status).toBe(200);
    expect(asked).toEqual([]);
    expect(calls()).toBe(0);
    expect(JSON.parse((await get(port, "/api/github/repos", t)).body)).toEqual({ repos: [], truncated: false });
    expect(asked).toEqual(["listOwners", "listRepos"]);
    // A path that is not there answers 404 for the verb, and a bad POST body is a 400.
    expect((await get(port, "/api/repos", t, "DELETE")).status).toBe(405);
    const bad = await get(port, "/api/repos", j, "POST", JSON.stringify({ github: "--help", path: dir }));
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body)).toMatchObject({ field: "github" });
    expect(asked).toEqual(["listOwners", "listRepos"]);
  });

  it("F2.2, F4.1a: GET /api/clones needs the token and the Host and Origin checks, refuses a malformed repo with 400, and answers only the folders of that repo", async () => {
    vi.stubEnv("HOME", dir);
    try {
      const clone = join(dir, "Developer", "gadget");
      mkdirSync(join(dir, "Developer", "other"), { recursive: true });
      mkdirSync(clone);
      for (const [folder, url] of [[clone, "https://github.com/acme/gadget.git"], [join(dir, "Developer", "other"), "https://github.com/acme/other.git"]] as const) {
        execFileSync("git", ["init", "-q", folder]);
        execFileSync("git", ["-C", folder, "remote", "add", "origin", url]);
      }
      const f = factory(countingGitHub().github);
      const file = join(dir, "shipit.yml");
      mkdirSync(join(dir, "work", "widget"), { recursive: true });
      writeFileSync(file, `repos:\n  - github: acme/widget\n    path: ${join(dir, "work", "widget")}\n`);
      f.configPath = file;
      const port = await serve(f);
      const t = { "X-Shipit-Token": TOKEN };
      const path = "/api/clones?github=acme/gadget";
      expect((await get(port, path, {})).status).toBe(401);
      expect((await get(port, path, { ...t, Origin: "http://evil.test" })).status).toBe(403);
      expect((await get(port, path, { ...t, Host: "evil.test" })).status).toBe(403);
      expect((await get(port, "/api/clones?github=--help", t)).status).toBe(400);
      expect((await get(port, "/api/clones", t)).status).toBe(400);
      const ok = await get(port, path, t);
      expect(ok.status).toBe(200);
      expect(JSON.parse(ok.body)).toEqual({ folders: [clone] });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("F2.6, F4.3: POST /api/repos/labels needs the token and passes the Host and Origin checks, takes only POST, and a bad body is a 400 that runs no gh", async () => {
    const { github, calls } = countingGitHub();
    const f = factory(github);
    const file = join(dir, "shipit.yml");
    writeFileSync(file, `repos:\n  - github: acme/widget\n    path: ${dir}\n`);
    f.configPath = file;
    const port = await serve(f);
    const j = { "X-Shipit-Token": TOKEN, "Content-Type": "application/json" };
    const send = JSON.stringify({ github: "acme/widget" });
    const path = "/api/repos/labels";
    expect((await get(port, path, { "Content-Type": "application/json" }, "POST", send)).status).toBe(401);
    expect((await get(port, path, { ...j, "X-Shipit-Token": "00".repeat(32) }, "POST", send)).status).toBe(401);
    expect((await get(port, path, { ...j, Origin: "http://evil.test" }, "POST", send)).status).toBe(403);
    expect((await get(port, path, { ...j, Host: "evil.test" }, "POST", send)).status).toBe(403);
    expect((await get(port, path, j, "GET")).status).toBe(405);
    const bad = await get(port, path, j, "POST", JSON.stringify({ github: "--help" }));
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body)).toMatchObject({ field: "github" });
    expect(calls()).toBe(0);
  });

  it("F4.1b: DELETE /api/repos/<owner>/<name> needs the token and passes the Host and Origin checks, then removes the repo; malformed answers 400, work in flight 409", async () => {
    const { github, calls } = countingGitHub();
    const f = factory(github);
    const file = join(dir, "shipit.yml");
    writeFileSync(file, `# keep\nrepos:\n  - github: acme/widget\n    path: ${dir}\n  - github: acme/gadget\n    path: ${dir}\n`);
    f.configPath = file;
    const port = await serve(f);
    const t = { "X-Shipit-Token": TOKEN };
    const before = readFileSync(file, "utf8");
    const path = "/api/repos/acme/widget";

    expect((await get(port, path, {}, "DELETE")).status).toBe(401);
    expect((await get(port, path, { "X-Shipit-Token": "00".repeat(32) }, "DELETE")).status).toBe(401);
    expect((await get(port, path, { ...t, Origin: "http://evil.test" }, "DELETE")).status).toBe(403);
    expect((await get(port, path, { ...t, Host: "evil.test" }, "DELETE")).status).toBe(403);
    expect(readFileSync(file, "utf8")).toBe(before);

    expect((await get(port, "/api/repos/acme", t, "DELETE")).status).toBe(400);
    expect((await get(port, "/api/repos/acme/widget/extra", t, "DELETE")).status).toBe(400);
    expect((await get(port, "/api/repos/acme/%E0%A4%A", t, "DELETE")).status).toBe(400);
    expect((await get(port, "/api/repos/acme/widget", t, "GET")).status).toBe(405);
    expect(readFileSync(file, "utf8")).toBe(before);

    noteLabelled(f, "acme/gadget", "inReview", true);
    const busy = await get(port, "/api/repos/acme/gadget", t, "DELETE");
    expect(busy.status).toBe(409);
    expect(JSON.parse(busy.body).error).toContain("acme/gadget has running or in-review issues");
    expect(readFileSync(file, "utf8")).toBe(before);

    const ok = await get(port, path, t, "DELETE");
    expect(ok.status).toBe(200);
    expect(readFileSync(file, "utf8")).toBe(before.replace("  - github: acme/widget\n    path: " + dir + "\n", ""));
    expect(calls()).toBe(0);
  });
});
