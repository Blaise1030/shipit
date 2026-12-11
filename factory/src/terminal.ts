// The UI's Terminal tab, server side (part 4, docs/specs/2026-12-10-factory-terminal.md): sessions of an
// interactive `claude` in a PTY, reached over a websocket on the UI server. A session is a coding agent
// with write tools on the owner's machine, so every way in is checked (F3) and nothing the client sends
// picks what runs: the program, its argv and its environment are fixed here, the folder comes from a list.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readdirSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { worktreePath, type Factory } from "./poll.ts";
import { repoSlug } from "./runner.ts";

export interface Pty {
  pid: number;
  onData(cb: (data: string) => void): void;
  onExit(cb: (e: { exitCode: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}
export interface SpawnOptions { cwd: string; env: Record<string, string>; cols: number; rows: number }
export type SpawnPty = (file: string, args: string[], opts: SpawnOptions) => Pty;

export interface TerminalOptions {
  token: string;
  /** Loads the PTY library; rejects when it can't (F2.7). Default: `node-pty`. */
  loadPty?: () => Promise<SpawnPty>;
  /** The environment sessions are built from, and where `claude` is looked for. Default: the factory's. */
  env?: NodeJS.ProcessEnv;
  /** How long a session may wait for its websocket (F3.5, 30 s), to authenticate (F3.2, 5 s), and between a kill and a SIGKILL (F2.4). */
  holdMs?: number;
  authMs?: number;
  killGraceMs?: number;
  /** F2.6b: how long a session may be idle (30 minutes), and the timers that time it: a test injects a clock it winds by hand. */
  idleMs?: number;
  clock?: Clock;
}

export interface Clock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
/** The real clock; its timers don't keep the factory alive. */
const realClock: Clock = {
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return t; },
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface TerminalInfo { available: boolean; reason?: string; folders: string[]; folderRepos: Record<string, string>; command: string; models: string[] }
export interface Reply { status: number; body: unknown }

export interface Terminals {
  info(): Promise<TerminalInfo>;
  create(body: unknown): Promise<Reply>;
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, allowed: { hosts: string[]; origins: string[] }): void;
  closeAll(): void;
}

/** F2.6a: sessions at once, counted from POST to exit. */
export const MAX_SESSIONS = 3;
/** F3.2: the first message's size limit. */
const MAX_AUTH_BYTES = 4096;
/** The most one websocket message may carry (a paste). */
const MAX_MESSAGE_BYTES = 1024 * 1024;
const COMMAND = "claude";
const DEFAULT_MODEL = "Default";
/** F2.1b: the models the tab offers; `Other…` is a full ID typed in, and only the ID reaches the server. */
const MODELS = [DEFAULT_MODEL, "opus", "sonnet", "haiku", "Other…"];
/** F2.1b: a model name or full ID. It starts with a letter or digit, so it can never read as a flag. */
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BUILD_RUNNING = "a build is running in this worktree";

/** F2.5: the only variables a session gets. TERM is set, not copied; everything else (cloud keys, TABSH_*) is left out. */
const ENV_ALLOWED = /^(PATH|HOME|USER|SHELL|LANG|LC_[A-Z_]*|TMPDIR|XDG_[A-Z_]*|GH_TOKEN|GITHUB_TOKEN|ANTHROPIC_[A-Z0-9_]*|CLAUDE_[A-Z0-9_]*)$/;

export function terminalEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) if (value !== undefined && ENV_ALLOWED.test(key)) env[key] = value;
  env.TERM = "xterm-256color";
  return env;
}

/** The first executable `name` on `pathVar`, as a shell's lookup finds it; null when there is none. */
function findOnPath(name: string, pathVar: string | undefined): string | null {
  for (const dir of (pathVar ?? "").split(delimiter)) {
    if (dir === "") continue;
    const file = join(dir, name);
    try {
      if (statSync(file).isFile()) return file;
    } catch {
      // not in this directory
    }
  }
  return null;
}

/** node-pty's spawn-helper must be executable; a package manager that skips install scripts leaves it without the bit. */
function makeHelperExecutable(): void {
  try {
    const root = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
    for (const helper of [join(root, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"), join(root, "build", "Release", "spawn-helper")]) {
      if (existsSync(helper)) chmodSync(helper, 0o755);
    }
  } catch {
    // reported by the import that follows
  }
}

/** The default PTY library: `node-pty`, an optional dependency (F2.7). */
async function loadNodePty(): Promise<SpawnPty> {
  const name = "node-pty"; // a variable, so a machine where it didn't install still typechecks and loads the rest
  const mod = (await import(name)) as { spawn?: SpawnFn; default?: { spawn: SpawnFn } };
  const spawn = mod.spawn ?? mod.default?.spawn;
  if (spawn === undefined) throw new Error("node-pty has no spawn");
  makeHelperExecutable();
  return (file, args, o) => spawn(file, args, { name: "xterm-256color", cwd: o.cwd, env: o.env, cols: o.cols, rows: o.rows, encoding: "utf8" });
}
type SpawnFn = (file: string, args: string[], opts: object) => Pty;

function sameToken(given: unknown, token: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

const reject = (socket: Duplex, status: number, text: string): void => {
  socket.on("error", () => {});
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};

const clamp = (n: unknown, fallback: number): number => (Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 1000 ? (n as number) : fallback);

interface Session {
  id: string;
  folder: string;
  ws: WebSocket | null;
  pty: Pty | null;
  exited: boolean;
  /** F2.8: the issue whose worktree this session is in; null for a watched repo's own path. */
  hold: { repo: string; issue: number } | null;
  /** The model's argv: `--model <name>`, or nothing for the default (F2.2). */
  args: string[];
  /** F2.6b: the idle timer, from the injected clock. */
  idle: unknown;
  /** The hold on the slot while no websocket has come (F3.5), then the time to authenticate (F3.2). */
  timer: ReturnType<typeof setTimeout> | null;
}

export function createTerminals(f: Factory, opts: TerminalOptions): Terminals {
  const holdMs = opts.holdMs ?? 30_000;
  const authMs = opts.authMs ?? 5_000;
  const killGraceMs = opts.killGraceMs ?? 3_000;
  const idleMs = opts.idleMs ?? 30 * 60_000;
  const clock = opts.clock ?? realClock;
  const sessions = new Map<string, Session>();
  let stopped = false;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  // The PTY library loads once; a failure is the answer for every request (F2.7), never a crash.
  const loaded = (opts.loadPty ?? loadNodePty)().then(
    (spawn) => ({ spawn, reason: null as string | null }),
    (err: unknown) => ({ spawn: null, reason: ((err as Error)?.message ?? String(err)).split("\n")[0]! }),
  );
  const env = () => opts.env ?? process.env;
  /** The factory's worktrees (F2.1b): `<worktreeRoot>/<owner>-<repo>/issue-<n>` folders of a watched repo, oldest issue first. */
  const worktrees = () => {
    const found: { path: string; repo: string; issue: number }[] = [];
    for (const r of f.config.repos) {
      let names: string[];
      try {
        names = readdirSync(join(f.config.worktreeRoot, repoSlug(r.github)), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
      } catch {
        continue; // no worktrees yet
      }
      const issues = names.flatMap((n) => /^issue-([1-9][0-9]*)$/.exec(n)?.[1] ?? []).map(Number).sort((a, b) => a - b);
      for (const issue of issues) found.push({ path: worktreePath(f.config, r.github, issue), repo: r.github, issue });
    }
    return found;
  };
  const folders = () => [...f.config.repos.map((r) => r.path), ...worktrees().map((w) => w.path)];
  /** Sidebar F2.4: each folder in `folders()` with the `owner/name` it belongs to, so the page never parses the `<owner>-<repo>` path. */
  const folderRepos = () => Object.fromEntries([...f.config.repos.map((r) => [r.path, r.github]), ...worktrees().map((w) => [w.path, w.repo])]);
  // F2.8: the poll and cleanup ask whether a session is open in an issue's worktree.
  f.held = (repo, issue) => [...sessions.values()].some((s) => s.hold?.repo === repo && s.hold.issue === issue);

  const clearIdle = (s: Session) => {
    if (s.idle !== null) clock.clearTimeout(s.idle);
    s.idle = null;
  };
  /** F2.6b: input or output restarts the idle time; at the end of it the session is killed and the page told. */
  const touch = (s: Session, ws: WebSocket) => {
    if (s.pty === null || s.exited) return;
    clearIdle(s);
    s.idle = clock.setTimeout(() => {
      s.idle = null;
      send(ws, JSON.stringify({ type: "idle" }), false);
      ws.close(1000, "idle");
      end(s);
    }, idleMs);
  };
  const clearTimer = (s: Session) => {
    if (s.timer !== null) clearTimeout(s.timer);
    s.timer = null;
  };
  /** Frees a session's slot. Once the server has stopped and the last session is gone, so is the exit net below. */
  const drop = (s: Session) => {
    sessions.delete(s.id);
    if (stopped && sessions.size === 0) process.off("exit", onProcessExit);
  };
  /** Ends a session: frees its slot at once if it never ran, else when its process exits. */
  const end = (s: Session) => {
    clearTimer(s);
    clearIdle(s);
    if (s.pty === null || s.exited) {
      drop(s);
      return;
    }
    // F2.4: the process dies within the grace period, with SIGKILL if SIGHUP didn't do it.
    const pty = s.pty;
    pty.kill();
    const t = setTimeout(() => { if (!s.exited) pty.kill("SIGKILL"); }, killGraceMs);
    t.unref();
  };
  const send = (ws: WebSocket, data: string | Buffer, binary: boolean) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(data, { binary });
  };
  /** F3.2: nothing started; the id is burned. */
  const unauthorized = (s: Session, ws: WebSocket) => {
    ws.close(4401, "unauthorized");
    end(s);
  };

  async function start(s: Session, ws: WebSocket, first: Record<string, unknown>): Promise<void> {
    const { spawn } = await loaded;
    const claude = findOnPath(COMMAND, env().PATH);
    if (spawn === null || ws.readyState !== WebSocket.OPEN) return end(s);
    if (claude === null) {
      send(ws, JSON.stringify({ type: "error", message: `${COMMAND} is not on PATH` }), false);
      ws.close(4500, "start failed");
      return end(s);
    }
    let pty: Pty;
    try {
      // F2.2: the program, its argv and its folder are fixed here; no shell, no command string.
      pty = spawn(claude, s.args, { cwd: s.folder, env: terminalEnv(env()), cols: clamp(first.cols, 80), rows: clamp(first.rows, 24) });
    } catch (err) {
      f.warn(`Terminal: ${COMMAND} didn't start in ${s.folder}: ${(err as Error).message}`);
      send(ws, JSON.stringify({ type: "error", message: `${COMMAND} didn't start: ${(err as Error).message}` }), false);
      ws.close(4500, "start failed");
      return end(s);
    }
    s.pty = pty;
    pty.onData((data) => { touch(s, ws); send(ws, Buffer.from(data, "utf8"), true); });
    pty.onExit(({ exitCode }) => {
      s.exited = true;
      clearIdle(s);
      drop(s);
      send(ws, JSON.stringify({ type: "exit", code: exitCode }), false);
      ws.close(1000, "exited");
    });
    send(ws, JSON.stringify({ type: "ready" }), false);
    touch(s, ws);
  }

  function connection(s: Session, ws: WebSocket): void {
    ws.on("error", () => {});
    if (s.ws !== null) return ws.close(4409, "session already has a websocket"); // F3.5
    s.ws = ws;
    clearTimer(s);
    s.timer = setTimeout(() => unauthorized(s, ws), authMs); // F3.2
    let authed = false;
    ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (!authed) {
        // F3.2: the first message is the token, text, at most 4 KB.
        let msg: unknown;
        try {
          msg = isBinary || data.length > MAX_AUTH_BYTES ? null : JSON.parse(data.toString("utf8"));
        } catch {
          msg = null;
        }
        const m = msg as Record<string, unknown> | null;
        if (m === null || typeof m !== "object" || m.type !== "auth" || !sameToken(m.token, opts.token)) return unauthorized(s, ws);
        authed = true;
        clearTimer(s);
        void start(s, ws, m);
        return;
      }
      if (s.pty === null || s.exited) return;
      touch(s, ws);
      if (isBinary) {
        // A write to a PTY whose child just died may throw; that must not take the factory down.
        try {
          s.pty.write(data.toString("utf8"));
        } catch {
          // its onExit follows
        }
        return;
      }
      try {
        const m = JSON.parse(data.toString("utf8")) as { type?: unknown; cols?: unknown; rows?: unknown };
        if (m.type === "resize") s.pty.resize(clamp(m.cols, 80), clamp(m.rows, 24));
      } catch {
        // not a control message: ignored
      }
    });
    // F2.4: the page closed, or the socket dropped.
    ws.on("close", () => end(s));
  }

  // Safety net for a factory that exits without closing the server: no `claude` outlives it.
  const onProcessExit = () => { for (const s of sessions.values()) if (s.pty !== null && !s.exited) s.pty.kill("SIGKILL"); };
  process.on("exit", onProcessExit);

  return {
    async info() {
      const { spawn, reason } = await loaded;
      return { available: spawn !== null, ...(reason !== null ? { reason } : {}), folders: folders(), folderRepos: folderRepos(), command: COMMAND, models: MODELS };
    },

    async create(body) {
      const { spawn, reason } = await loaded;
      if (spawn === null) return { status: 503, body: { error: `Terminal unavailable: ${reason}` } };
      const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
      // F3.3: the browser can't pick a path or a model; both come from the lists.
      if (typeof b.folder !== "string" || !folders().includes(b.folder)) return { status: 400, body: { error: "folder: not one of the watched repos' paths" } };
      // F2.1b, F3.3: Default, an alias or a full ID; the pattern keeps it from ever reading as a flag.
      const model = b.model === undefined || b.model === null || b.model === "" || b.model === DEFAULT_MODEL ? null : b.model;
      if (model !== null && !(typeof model === "string" && MODEL_NAME.test(model))) {
        return { status: 400, body: { error: "model: Default, opus, sonnet, haiku, or a model ID of letters, digits, '.', '_' and '-' (at most 64, starting with a letter or digit)" } };
      }
      if (!statSync(b.folder, { throwIfNoEntry: false })?.isDirectory()) return { status: 400, body: { error: "folder: not a directory" } };
      // F2.3: two agents in one worktree would collide, so one with a run in the queue's active set is refused.
      const hold = worktrees().find((w) => w.path === b.folder) ?? null;
      if (hold !== null && [...f.active, ...f.claimed].some((c) => c.repo === hold.repo && c.issue === hold.issue)) return { status: 422, body: { error: BUILD_RUNNING } };
      if (findOnPath(COMMAND, env().PATH) === null) return { status: 503, body: { error: `Terminal unavailable: ${COMMAND} is not on PATH` } };
      if (sessions.size >= MAX_SESSIONS) return { status: 429, body: { error: `${MAX_SESSIONS} sessions are already open` } };
      const s: Session = { id: randomBytes(16).toString("hex"), folder: b.folder, hold: hold === null ? null : { repo: hold.repo, issue: hold.issue }, args: model === null ? [] : ["--model", model], idle: null, ws: null, pty: null, exited: false, timer: null };
      // F3.5: the slot is held 30 seconds for the websocket.
      s.timer = setTimeout(() => end(s), holdMs);
      s.timer.unref();
      sessions.set(s.id, s);
      return { status: 200, body: { id: s.id } };
    },

    upgrade(req, socket, head, allowed) {
      // F3.1: Host and Origin, as for every HTTP request; an upgrade with no Origin isn't a page of ours.
      const origin = req.headers.origin;
      if (!allowed.hosts.includes(req.headers.host ?? "") || origin === undefined || !allowed.origins.includes(origin)) return reject(socket, 403, "Forbidden");
      const id = /^\/api\/terminal\/([0-9a-f]{32})$/.exec((req.url ?? "").split("?")[0]!)?.[1];
      const s = id === undefined ? undefined : sessions.get(id);
      if (s === undefined) return reject(socket, 404, "Not Found");
      wss.handleUpgrade(req, socket, head, (ws) => connection(s, ws));
    },

    closeAll() {
      stopped = true;
      for (const s of sessions.values()) {
        s.ws?.close(1012, "factory restarted"); // F3.4
        end(s);
      }
      for (const ws of wss.clients) ws.close(1012, "factory restarted");
      if (sessions.size === 0) process.off("exit", onProcessExit);
    },
  };
}
