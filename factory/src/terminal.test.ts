// The Terminal tab's server side (docs/specs/2026-12-10-factory-terminal.md, slice 1): each test drives the real
// UI server over HTTP and a real websocket client, with a fake PTY standing in for node-pty.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import { createFactory, type Factory } from "./poll.ts";
import { startServer } from "./server.ts";
import type { Pty, SpawnOptions, TerminalOptions } from "./terminal.ts";

const TOKEN = "ab".repeat(32);

/** A PTY that records what it was given; `emit` and `exit` play the program's side. */
class FakePty implements Pty {
  pid = 4242;
  written: string[] = [];
  size: [number, number] | null = null;
  kills: (string | undefined)[] = [];
  dataCb: (d: string) => void = () => {};
  exitCb: (e: { exitCode: number }) => void = () => {};
  ignoreKill = false;
  onData(cb: (d: string) => void) { this.dataCb = cb; }
  onExit(cb: (e: { exitCode: number }) => void) { this.exitCb = cb; }
  write(d: string) {
    if (this.throwOnWrite) throw new Error("write EBADF");
    this.written.push(d);
  }
  throwOnWrite = false;
  resize(c: number, r: number) { this.size = [c, r]; }
  kill(signal?: string) {
    this.kills.push(signal);
    if (!this.ignoreKill || signal === "SIGKILL") this.exitCb({ exitCode: 129 });
  }
  emit(d: string) { this.dataCb(d); }
  exit(code: number) { this.exitCb({ exitCode: code }); }
}

interface Spawned { file: string; args: string[]; opts: SpawnOptions; pty: FakePty }

let root: string;
let repoPath: string;
let spawned: Spawned[];
let ignoreKill: boolean;
let closeServer: (() => Promise<void>) | null;
const sockets: WebSocket[] = [];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "terminal-test-")));
  repoPath = join(root, "widget");
  mkdirSync(repoPath);
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "claude"), "#!/bin/sh\n");
  chmodSync(join(root, "bin", "claude"), 0o755);
  spawned = [];
  ignoreKill = false;
  closeServer = null;
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await closeServer?.();
  rmSync(root, { recursive: true, force: true });
});

function factory(): Factory {
  const config: FactoryConfig = {
    pollIntervalSeconds: 60, concurrency: 1, runTimeoutMinutes: 90, worktreeRoot: join(root, "wt"), logDir: join(root, "logs"),
    models: {}, labels: DEFAULT_LABELS, allowedTools: ["Read"], ui: { port: 0 },
    repos: [{ github: "acme/widget", path: repoPath }],
  };
  return createFactory(config, {
    github: {} as GitHub, startRun: () => { throw new Error("no runs"); }, fetchDefaultTip: async () => "abc", readAtCommit: async () => null,
    ensureWorktree: async () => { throw new Error("no worktrees"); }, log: () => {}, warn: () => {},
  } as never);
}

async function serve(extra: Partial<TerminalOptions> = {}): Promise<{ port: number; base: string; post(body: unknown, headers?: Record<string, string>): Promise<Response> }> {
  const srv = await startServer(factory(), {
    port: 0, token: TOKEN, uiDir: join(root, "no-ui"),
    terminal: {
      env: { PATH: join(root, "bin"), HOME: "/home/x" },
      loadPty: async () => (file, args, opts) => {
        const pty = new FakePty();
        pty.ignoreKill = ignoreKill;
        spawned.push({ file, args, opts, pty });
        return pty;
      },
      ...extra,
    },
  });
  closeServer = srv.close;
  const base = `http://127.0.0.1:${srv.port}`;
  const post = (body: unknown, headers: Record<string, string> = { "X-Shipit-Token": TOKEN }) =>
    fetch(`${base}/api/terminal`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { port: srv.port, base, post };
}

/** A websocket to the session, with every message and the close recorded; open once the upgrade has answered. */
function connect(port: number, id: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/terminal/${id}`, { origin: `http://127.0.0.1:${port}`, headers });
  sockets.push(ws);
  const messages: { data: string; binary: boolean }[] = [];
  const state = { closed: null as { code: number; reason: string } | null, refused: null as number | null };
  ws.on("message", (data, binary) => messages.push({ data: data.toString(), binary }));
  ws.on("close", (code, reason) => { state.closed = { code, reason: reason.toString() }; });
  ws.on("unexpected-response", (_req, res) => { state.refused = res.statusCode ?? 0; res.resume(); });
  const opened = new Promise<void>((resolve) => ws.once("open", () => resolve()));
  return { ws, messages, state, opened };
}

const until = async (cond: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const auth = (extra: object = {}) => JSON.stringify({ type: "auth", token: TOKEN, cols: 100, rows: 30, ...extra });

async function session(s: { post: (b: unknown) => Promise<Response> }, body: unknown = { folder: repoPath }): Promise<string> {
  const res = await s.post(body);
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

describe("F2.1a: the tab's contents", () => {
  it("lists the watched repos' paths, offers only the default model, and names the command", async () => {
    const s = await serve();
    const res = await fetch(`${s.base}/api/terminal`, { headers: { "X-Shipit-Token": TOKEN } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: true, folders: [repoPath], command: "claude", models: ["Default"] });
  });
});

describe("F2.2: Start runs claude in a PTY", () => {
  it("sets a CSP that lets the page open a websocket to this server and show xterm's inline styles, and still allows no inline script", async () => {
    const s = await serve();
    const csp = (await fetch(`${s.base}/`)).headers.get("content-security-policy") ?? "";
    const connect = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src"));
    expect(connect).toBe(`connect-src 'self' ws://127.0.0.1:${s.port} ws://localhost:${s.port}`);
    // xterm.js sets its colours and row sizes as inline styles; without this the text is drawn black on black.
    // Scripts stay 'self' only: `script-src` falls back to default-src, which has no 'unsafe-inline'.
    const style = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("style-src"));
    expect(style).toBe("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("default-src 'self';");
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
  });

  it("starts claude with fixed argv and no shell in the folder only once the websocket has authenticated, and carries keystrokes, resizes and output", async () => {
    const s = await serve();
    const id = await session(s);
    expect(spawned).toHaveLength(0); // POST starts nothing
    const c = connect(s.port, id);
    await c.opened;
    await new Promise((r) => setTimeout(r, 100));
    expect(spawned).toHaveLength(0); // an open socket that hasn't authenticated starts nothing
    c.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY to start");
    expect(spawned[0]!.file).toBe(join(root, "bin", "claude"));
    expect(spawned[0]!.args).toEqual([]);
    expect(spawned[0]!.opts.cwd).toBe(repoPath);
    expect([spawned[0]!.opts.cols, spawned[0]!.opts.rows]).toEqual([100, 30]);

    const pty = spawned[0]!.pty;
    c.ws.send(Buffer.from("hi\r"), { binary: true });
    await until(() => pty.written.length > 0, "the keystrokes");
    expect(pty.written.join("")).toBe("hi\r");
    c.ws.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    await until(() => pty.size !== null, "the resize");
    expect(pty.size).toEqual([120, 40]);
    pty.emit("hello é");
    await until(() => c.messages.some((m) => m.binary), "the output");
    expect(c.messages.filter((m) => m.binary).map((m) => m.data).join("")).toBe("hello é");
  });
});

describe("sessions that can't run", () => {
  it("tells the page and closes the socket when claude has left PATH since the POST", async () => {
    const s = await serve();
    const id = await session(s);
    rmSync(join(root, "bin", "claude"));
    const c = connect(s.port, id);
    await c.opened;
    c.ws.send(auth());
    await until(() => c.state.closed !== null, "the close");
    expect(c.state.closed!.code).toBe(4500);
    expect(c.messages.filter((m) => !m.binary).map((m) => JSON.parse(m.data).type)).toContain("error");
    expect(spawned).toHaveLength(0);
  });

  it("keeps the factory and the session alive when writing to a dying PTY throws", async () => {
    const s = await serve();
    const c = connect(s.port, await session(s));
    await c.opened;
    c.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY");
    spawned[0]!.pty.throwOnWrite = true;
    c.ws.send(Buffer.from("x"), { binary: true });
    await new Promise((r) => setTimeout(r, 100));
    expect((await fetch(`${s.base}/api/terminal`, { headers: { "X-Shipit-Token": TOKEN } })).status).toBe(200);
  });
});

describe("F2.4: the session ends with claude, and with the page", () => {
  it("tells the page `exit <code>` when claude exits, and frees the session", async () => {
    const s = await serve();
    const c = connect(s.port, await session(s));
    await c.opened;
    c.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY");
    spawned[0]!.pty.exit(3);
    await until(() => c.state.closed !== null, "the close");
    expect(c.messages.filter((m) => !m.binary).map((m) => JSON.parse(m.data))).toContainEqual({ type: "exit", code: 3 });
    expect(c.state.closed!.code).toBe(1000);
  });

  it("kills claude when the socket drops, and again with SIGKILL when it won't die", async () => {
    ignoreKill = true;
    const s = await serve({ killGraceMs: 50 });
    const c = connect(s.port, await session(s));
    await c.opened;
    c.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY");
    c.ws.terminate();
    await until(() => spawned[0]!.pty.kills.length >= 2, "both kills", 1500);
    expect(spawned[0]!.pty.kills).toEqual([undefined, "SIGKILL"]);
  });
});

describe("F2.5: the session's environment", () => {
  it("is the allowlist, with TERM set, and leaves out TABSH_*, cloud keys and the start token", async () => {
    const env = {
      PATH: join(root, "bin"), HOME: "/home/x", USER: "x", SHELL: "/bin/zsh", TERM: "dumb", LANG: "en_US.UTF-8", LC_ALL: "C", LC_CTYPE: "UTF-8",
      TMPDIR: "/tmp/x", XDG_CONFIG_HOME: "/xdg", GH_TOKEN: "gh", GITHUB_TOKEN: "ght", ANTHROPIC_API_KEY: "ak", CLAUDE_CODE_USE_BEDROCK: "1",
      TABSH_SESSION_ID: "s", AWS_SECRET_ACCESS_KEY: "aws", NPM_TOKEN: "npm", SHIPIT_TOKEN: TOKEN, CLAUDECODE: "1",
    };
    const s = await serve({ env });
    const c = connect(s.port, await session(s));
    await c.opened;
    c.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY");
    expect(spawned[0]!.opts.env).toEqual({
      PATH: join(root, "bin"), HOME: "/home/x", USER: "x", SHELL: "/bin/zsh", TERM: "xterm-256color", LANG: "en_US.UTF-8", LC_ALL: "C", LC_CTYPE: "UTF-8",
      TMPDIR: "/tmp/x", XDG_CONFIG_HOME: "/xdg", GH_TOKEN: "gh", GITHUB_TOKEN: "ght", ANTHROPIC_API_KEY: "ak", CLAUDE_CODE_USE_BEDROCK: "1",
    });
  });
});

describe("F2.6a: at most three sessions", () => {
  it("answers 429 to a fourth and starts nothing, and takes one again once a session ends", async () => {
    const s = await serve();
    const ids = [await session(s), await session(s), await session(s)];
    const fourth = await s.post({ folder: repoPath });
    expect(fourth.status).toBe(429);
    expect(spawned).toHaveLength(0);
    const c = connect(s.port, ids[0]!);
    await c.opened;
    c.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY");
    spawned[0]!.pty.exit(0);
    await until(() => c.state.closed !== null, "the close");
    expect((await s.post({ folder: repoPath })).status).toBe(200);
  });
});

describe("F2.7: no node-pty", () => {
  it("says why, refuses to start, and leaves every other route working", async () => {
    const s = await serve({ loadPty: async () => { throw new Error("Cannot find module 'node-pty'"); } });
    const info = (await (await fetch(`${s.base}/api/terminal`, { headers: { "X-Shipit-Token": TOKEN } })).json()) as { available: boolean; reason: string };
    expect(info.available).toBe(false);
    expect(info.reason).toBe("Cannot find module 'node-pty'");
    expect((await s.post({ folder: repoPath })).status).toBe(503);
    expect((await fetch(`${s.base}/api/state`, { headers: { "X-Shipit-Token": TOKEN } })).status).toBe(200);
  });

  it("is an optional dependency, so a failed native build can't fail npm install", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as Record<string, Record<string, string>>;
    expect(Object.keys(pkg.optionalDependencies ?? {})).toContain("node-pty");
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain("node-pty");
  });
});

describe("F3.1: Host and Origin on the upgrade", () => {
  it("refuses with 403 an upgrade with a foreign Host, a foreign Origin or none", async () => {
    const s = await serve();
    const id = await session(s);
    const badHost = connect(s.port, id, { Host: "evil.test" });
    const badOrigin = new WebSocket(`ws://127.0.0.1:${s.port}/api/terminal/${id}`, { origin: "http://evil.test" });
    sockets.push(badOrigin);
    const noOrigin = new WebSocket(`ws://127.0.0.1:${s.port}/api/terminal/${id}`);
    sockets.push(noOrigin);
    const codes: number[] = [];
    for (const w of [badOrigin, noOrigin]) w.on("unexpected-response", (_r, res) => { codes.push(res.statusCode ?? 0); res.resume(); });
    badOrigin.on("error", () => {});
    noOrigin.on("error", () => {});
    badHost.ws.on("error", () => {});
    await until(() => badHost.state.refused !== null && codes.length === 2, "three refusals");
    expect(badHost.state.refused).toBe(403);
    expect(codes).toEqual([403, 403]);
    expect(spawned).toHaveLength(0);
  });
});

describe("F3.2: the first message carries the token", () => {
  for (const [name, send] of [
    ["says nothing within the time", null],
    ["sends the wrong token", JSON.stringify({ type: "auth", token: "0".repeat(64) })],
    ["sends something that isn't the token", "hello"],
    ["sends a first message over 4 KB", JSON.stringify({ type: "auth", token: TOKEN, pad: "x".repeat(5000) })],
  ] as const) {
    it(`closes 4401 and starts nothing when the client ${name}`, async () => {
      const s = await serve({ authMs: 150 });
      const c = connect(s.port, await session(s));
      await c.opened;
      if (send !== null) c.ws.send(send);
      await until(() => c.state.closed !== null, "the close");
      expect(c.state.closed!.code).toBe(4401);
      expect(spawned).toHaveLength(0);
    });
  }

  it("ignores a token in the URL", async () => {
    const s = await serve({ authMs: 150 });
    const id = await session(s);
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/api/terminal/${id}?token=${TOKEN}`, { origin: `http://127.0.0.1:${s.port}` });
    sockets.push(ws);
    let code = 0;
    ws.on("close", (c) => { code = c; });
    await until(() => code !== 0, "the close");
    expect(code).toBe(4401);
    expect(spawned).toHaveLength(0);
  });
});

describe("F3.3: the token and the lists on every route", () => {
  it("refuses POST without the token, a folder that isn't a watched repo's path, and a model other than the default", async () => {
    const s = await serve();
    expect((await s.post({ folder: repoPath }, {})).status).toBe(401);
    expect((await fetch(`${s.base}/api/terminal`)).status).toBe(401); // the folder list too
    expect((await s.post({ folder: repoPath }, { "X-Shipit-Token": "0".repeat(64) })).status).toBe(401);
    for (const body of [
      { folder: "/etc" }, { folder: join(repoPath, "..") }, { folder: `${repoPath}/../widget` }, { folder: join(repoPath, "sub") }, {}, { folder: 5 },
      { folder: repoPath, model: "opus" }, { folder: repoPath, model: "--evil" },
    ]) expect((await s.post(body)).status, JSON.stringify(body)).toBe(400);
    expect((await s.post({ folder: repoPath, model: null })).status).toBe(200);
    expect((await s.post({ folder: repoPath, model: "Default" })).status).toBe(200);
    expect(spawned).toHaveLength(0);
  });
});

describe("F3.4: a factory restart ends every session", () => {
  it("closes every live socket with 1012 and kills every claude when the server stops", async () => {
    const s = await serve();
    const a = connect(s.port, await session(s));
    const b = connect(s.port, await session(s));
    await session(s); // a third, held and never connected
    await Promise.all([a.opened, b.opened]);
    a.ws.send(auth());
    b.ws.send(auth());
    await until(() => spawned.length === 2, "both PTYs");
    await closeServer!();
    closeServer = null;
    await until(() => a.state.closed !== null && b.state.closed !== null, "both closes");
    expect([a.state.closed!.code, b.state.closed!.code]).toEqual([1012, 1012]);
    expect(spawned.map((p) => p.pty.kills.length > 0)).toEqual([true, true]);
  });
});

describe("timers end with their purpose", () => {
  it("leaves a session running past the auth wait and the slot hold once it has connected and authenticated", async () => {
    const s = await serve({ authMs: 100, holdMs: 100 });
    const c = connect(s.port, await session(s));
    await c.opened;
    c.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY");
    await new Promise((r) => setTimeout(r, 400)); // well past both timers
    expect(c.state.closed).toBeNull();
    expect(spawned[0]!.pty.kills).toEqual([]);
    c.ws.send(Buffer.from("still here"), { binary: true });
    await until(() => spawned[0]!.pty.written.length > 0, "the keystrokes after the timers");
  });
});

describe("F3.5: a session id holds a slot for one websocket", () => {
  it("answers distinct random 128-bit ids", async () => {
    const s = await serve();
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      ids.push(await session(s));
      // Free the slot again, so 40 can be made: each is held 30 s by default but a connection that ends frees it.
      const c = connect(s.port, ids[i]!);
      await c.opened;
      c.ws.terminate();
      await until(() => c.state.closed !== null, "the close");
    }
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(ids).size).toBe(40);
    expect(new Set(ids.map((id) => id.slice(0, 8))).size).toBeGreaterThan(35); // not a counter or a timestamp
  });

  it("frees the slot when no websocket comes in time, and the id stops working", async () => {
    const s = await serve({ holdMs: 100 });
    const ids = [await session(s), await session(s), await session(s)];
    expect((await s.post({ folder: repoPath })).status).toBe(429);
    // Polled, not slept: the slot is free once the hold has passed.
    let status = 429;
    for (const end = Date.now() + 3000; status === 429 && Date.now() < end; ) {
      await new Promise((r) => setTimeout(r, 20));
      status = (await s.post({ folder: repoPath })).status;
    }
    expect(status).toBe(200);
    const late = connect(s.port, ids[0]!);
    late.ws.on("error", () => {});
    await until(() => late.state.refused !== null, "a refusal");
    expect(late.state.refused).toBe(404);
  });

  it("closes a second websocket with 4409 and leaves the first working", async () => {
    const s = await serve();
    const id = await session(s);
    const first = connect(s.port, id);
    await first.opened;
    const second = connect(s.port, id);
    await second.opened;
    await until(() => second.state.closed !== null, "the second close");
    expect(second.state.closed!.code).toBe(4409);
    first.ws.send(auth());
    await until(() => spawned.length === 1, "the PTY");
    expect(first.state.closed).toBeNull();
    expect(spawned).toHaveLength(1);
  });
});
