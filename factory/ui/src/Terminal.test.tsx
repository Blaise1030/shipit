// The Terminal tab (docs/specs/2026-12-10-factory-terminal.md, slice 1). jsdom can't run xterm.js or open
// a websocket, so those two are fakes here; the tab, its fetches and its messages are the real ones.
// ui/e2e/terminal.spec.ts drives the real xterm in a real browser.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.tsx";
import { selectTab } from "./selectTab.ts";
import TerminalTab from "./Terminal.tsx";

const xterm = vi.hoisted(() => ({
  instances: [] as { written: Uint8Array[]; disposed: boolean; dataCb: (d: string) => void; resizeCb: (s: { cols: number; rows: number }) => void }[],
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 90;
    rows = 33;
    written: Uint8Array[] = [];
    disposed = false;
    dataCb: (d: string) => void = () => {};
    resizeCb: (s: { cols: number; rows: number }) => void = () => {};
    constructor() { xterm.instances.push(this); }
    // xterm's own signatures: `term.onData(listener)` registers a listener.
    onData(cb: (d: string) => void) { this.dataCb = cb; }
    onResize(cb: (s: { cols: number; rows: number }) => void) { this.resizeCb = cb; }
    open() {}
    loadAddon() {}
    focus() {}
    write(d: Uint8Array) { this.written.push(d); }
    dispose() { this.disposed = true; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 0;
  binaryType = "";
  sent: (string | Uint8Array)[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string | ArrayBuffer }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  url: string;
  send(d: string | Uint8Array) { this.sent.push(d); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.onopen?.(); }
  say(msg: object) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  drop(code: number) { this.readyState = 3; this.onclose?.({ code }); }
}

const TOKEN = "ab".repeat(32);
let fetchMock: ReturnType<typeof vi.fn>;

function stubFetch(info: object, onPost: () => Response = () => new Response(JSON.stringify({ id: "f".repeat(32) }), { status: 200 })) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/terminal" && init?.method === "POST") return onPost();
    if (url === "/api/terminal") return new Response(JSON.stringify(info), { status: 200 });
    if (url === "/api/state") return new Response(JSON.stringify({ etag: "e", lastPollAt: null, repos: [], rows: [] }), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
}

const AVAILABLE = { available: true, folders: ["/src/widget", "/src/gadget"], command: "claude", models: ["Default"] };

beforeEach(() => {
  FakeSocket.all = [];
  xterm.instances.length = 0;
  vi.stubGlobal("WebSocket", FakeSocket);
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const enabled = (el: HTMLElement) => !(el as HTMLButtonElement).disabled;

async function started() {
  render(<TerminalTab token={TOKEN} onRejected={() => {}} />);
  const start = await screen.findByRole("button", { name: "Start" });
  await waitFor(() => expect(enabled(start)).toBe(true));
  fireEvent.click(start);
  await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
  return FakeSocket.all[0]!;
}

describe("F2.1a: the tab", () => {
  it("lists the watched repos' paths, shows Model Default and the command, and has Start", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab token={TOKEN} onRejected={() => {}} />);
    const folder = await screen.findByLabelText("Folder");
    expect(Array.from((folder as HTMLSelectElement).options).map((o) => o.text)).toEqual(["/src/widget", "/src/gadget"]);
    expect((screen.getByLabelText("Model") as HTMLSelectElement).value).toBe("Default");
    expect(screen.getByText("claude", { selector: "code" })).toBeTruthy();
    expect(enabled(await screen.findByRole("button", { name: "Start" }))).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/terminal", expect.objectContaining({ headers: { "X-Shipit-Token": TOKEN } }));
  });
});

describe("F2.2: Start", () => {
  it("posts the chosen folder with the token, then opens the websocket and sends the token first with the terminal's size", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab token={TOKEN} onRejected={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Folder"), { target: { value: "/src/gadget" } });
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(post[1].headers).toEqual({ "X-Shipit-Token": TOKEN, "Content-Type": "application/json" });
    expect(JSON.parse(post[1].body)).toEqual({ folder: "/src/gadget" });
    const ws = FakeSocket.all[0]!;
    expect(ws.url).toBe(`ws://${window.location.host}/api/terminal/${"f".repeat(32)}`);
    expect(ws.url).not.toContain(TOKEN); // the token never rides in the URL
    ws.open();
    expect(ws.sent).toHaveLength(1);
    expect(JSON.parse(ws.sent[0] as string)).toEqual({ type: "auth", token: TOKEN, cols: 90, rows: 33 });
  });

  it("sends keystrokes and resizes to the session and writes its output to the terminal", async () => {
    stubFetch(AVAILABLE);
    const ws = await started();
    ws.open();
    ws.say({ type: "ready" });
    const term = xterm.instances[0]!;
    term.dataCb("hi");
    expect(new TextDecoder().decode(ws.sent[1] as Uint8Array)).toBe("hi");
    term.resizeCb({ cols: 120, rows: 40 });
    expect(JSON.parse(ws.sent[2] as string)).toEqual({ type: "resize", cols: 120, rows: 40 });
    ws.onmessage!({ data: new TextEncoder().encode("out").buffer });
    expect(new TextDecoder().decode(term.written[0])).toBe("out");
  });

  it("shows the server's reason when it refuses, and opens no websocket", async () => {
    stubFetch(AVAILABLE, () => new Response(JSON.stringify({ error: "3 sessions are already open" }), { status: 429 }));
    render(<TerminalTab token={TOKEN} onRejected={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    expect((await screen.findByRole("status")).textContent).toContain("3 sessions are already open");
    expect(FakeSocket.all).toHaveLength(0);
  });
});

describe("F2.4: the session ends", () => {
  it("says `Session ended (exit <code>)` when claude exits", async () => {
    stubFetch(AVAILABLE);
    const ws = await started();
    ws.open();
    ws.say({ type: "ready" });
    ws.say({ type: "exit", code: 2 });
    ws.drop(1000);
    expect((await screen.findByRole("status")).textContent).toBe("Session ended (exit 2)");
    expect(enabled(screen.getByRole("button", { name: "Start" }))).toBe(true);
  });

  it("closes the websocket, which kills claude, when the tab goes away", async () => {
    stubFetch(AVAILABLE);
    const ws = await started();
    ws.open();
    cleanup();
    expect(ws.closed).toBe(true);
    expect(xterm.instances[0]!.disposed).toBe(true);
  });
});

describe("F3.4: the factory restarts", () => {
  it("keeps the server's reason when claude didn't start, instead of a generic close message", async () => {
    stubFetch(AVAILABLE);
    const ws = await started();
    ws.open();
    ws.say({ type: "error", message: "claude didn't start: posix_spawnp failed" });
    ws.drop(4500);
    expect((await screen.findByRole("status")).textContent).toBe("claude didn't start: posix_spawnp failed");
  });

  it("tells the page the factory restarted when the server closes the socket with 1012", async () => {
    stubFetch(AVAILABLE);
    const ws = await started();
    ws.open();
    ws.say({ type: "ready" });
    ws.drop(1012);
    expect((await screen.findByRole("status")).textContent).toBe("The factory restarted: open the URL it printed");
  });
});

describe("F2.7: no node-pty", () => {
  it("says `Terminal unavailable: <reason>` and disables Start, while the other tabs still work", async () => {
    stubFetch({ available: false, reason: "Cannot find module 'node-pty'", folders: ["/src/widget"], command: "claude", models: ["Default"] });
    window.history.replaceState(null, "", `/#token=${TOKEN}`);
    render(<App />);
    selectTab("Terminal");
    expect((await screen.findByRole("alert")).textContent).toBe("Terminal unavailable: Cannot find module 'node-pty'");
    expect(enabled(screen.getByRole("button", { name: "Start" }))).toBe(false);
    selectTab("Graph");
    await screen.findByText("No requests yet.");
  });
});
