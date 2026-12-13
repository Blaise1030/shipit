// The local UI's HTTP server (part 3, docs/specs/2026-12-10-factory-ui.md § Approach): node:http on
// 127.0.0.1 only (F1.2), inside the factory process. Every request must name this server as its
// Host and, if it has an Origin, come from this server's page (F1.4); every /api/ request must carry
// the start token (F1.3). It serves the built UI from `uiDir` and the API from api.ts.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, sep } from "node:path";
import { pipeline } from "node:stream";
import { handleApi } from "./api.ts";
import type { Factory } from "./poll.ts";
import { createTerminals, type TerminalOptions } from "./terminal.ts";

/** F1.1: 32 random bytes, hex encoded, new on every start. */
export function newToken(): string {
  return randomBytes(32).toString("hex");
}

/** F1.1: the URL `start` prints; the token rides in the fragment, which browsers never send. */
export function uiUrl(port: number, token: string): string {
  return `http://127.0.0.1:${port}/#token=${token}`;
}

/**
 * The line `start` prints about the UI: its URL (F1.1), or, with no built UI in `uiDir`, how to
 * build it (F1.8). The server serves the API either way.
 */
export function uiLine(port: number, token: string, uiDir: string): string {
  return existsSync(join(uiDir, "index.html")) ? `UI: ${uiUrl(port, token)}` : "UI not built: run npm install in factory/";
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Sent with every answer: no framing, no sniffing, no referrer. */
const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

/**
 * The page may load only its own files, and open a websocket only to this server (the Terminal tab). `'self'`
 * alone leaves out `ws:` in some browsers, so the two hosts are named. xterm.js sets its colours and sizes as
 * inline styles, so styles may be inline; scripts may not (`script-src` falls back to `default-src 'self'`).
 */
function contentSecurityPolicy(hosts: string[]): string {
  return `default-src 'self'; img-src 'self' data:; connect-src 'self' ${hosts.map((h) => `ws://${h}`).join(" ")}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
}

/** Compares in constant time, so the answer's timing says nothing about how much of a guess was right. */
function sameToken(given: string | string[] | undefined, token: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function plain(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end(`${text}\n`);
}

/** A file of the built UI, or 404; `/` is index.html. Paths that leave `uiDir` are refused. */
async function serveFile(uiDir: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") return plain(res, 405, "Method not allowed");
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  } catch {
    return plain(res, 400, "Bad path");
  }
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(uiDir, path));
  if (!file.startsWith(uiDir + sep) || path.includes("\0")) return plain(res, 404, "Not found");
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return plain(res, 404, "Not found");
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    "Content-Length": info.size,
    // Vite names assets by content hash; index.html must be read fresh to find the current ones.
    "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
  });
  if (req.method === "HEAD") return void res.end();
  // pipeline handles a read error (dist rebuilt under us) and a closed connection: only this answer fails, never the factory.
  pipeline(createReadStream(file), res, () => {});
}

/**
 * Starts the UI server on 127.0.0.1:`port` (0: any free port, F1.9). Resolves once it listens, with
 * the port it got; rejects if it can't listen.
 */
export async function startServer(f: Factory, opts: { port: number; token: string; uiDir: string; terminal?: Omit<TerminalOptions, "token"> }): Promise<{ port: number; endSessions(): void; close(): Promise<void> }> {
  const uiDir = normalize(opts.uiDir);
  const terminals = createTerminals(f, { ...opts.terminal, token: opts.token });
  let allowedHosts: string[] = [];
  let allowedOrigins: string[] = [];
  const server = createServer((req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    res.setHeader("Content-Security-Policy", contentSecurityPolicy(allowedHosts));
    // F1.4: before anything else, so a page on another site learns nothing, token or not.
    const origin = req.headers.origin;
    if (!allowedHosts.includes(req.headers.host ?? "") || (origin !== undefined && !allowedOrigins.includes(origin))) {
      return plain(res, 403, "Forbidden");
    }
    const path = (req.url ?? "/").split("?")[0]!;
    const work = path === "/api" || path.startsWith("/api/")
      ? sameToken(req.headers["x-shipit-token"], opts.token) ? handleApi(f, req, res, terminals) : Promise.resolve(plain(res, 401, "Unauthorized"))
      : serveFile(uiDir, req, res);
    work.catch((err: Error) => {
      f.warn(`UI server: ${req.method} ${path} failed: ${err.message}`);
      if (!res.headersSent) plain(res, 500, "Internal error");
      else res.destroy();
    });
  });
  server.on("upgrade", (req, socket, head) => terminals.upgrade(req, socket, head, { hosts: allowedHosts, origins: allowedOrigins }));
  await new Promise<void>((resolve, reject) => {
    // F1.5: say what to do, not Node's EADDRINUSE.
    const failed = (err: NodeJS.ErrnoException) =>
      reject(err.code === "EADDRINUSE" ? new Error(`UI port ${opts.port} is in use; set ui.port in shipit.yml`) : err);
    server.once("error", failed);
    server.listen(opts.port, "127.0.0.1", () => {
      server.off("error", failed);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  allowedOrigins = allowedHosts.map((h) => `http://${h}`);
  return {
    port,
    /** Ends every Terminal session now, telling each page the factory is stopping (F3.4): for a signal, which skips `close`. */
    endSessions: () => terminals.closeAll(),
    close: () => new Promise<void>((resolve) => {
      terminals.closeAll();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
