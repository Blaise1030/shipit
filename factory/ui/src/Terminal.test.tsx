// The Terminal tab (docs/specs/2026-12-10-factory-terminal.md, slice 1). jsdom can't run xterm.js or open
// a websocket, so those two are fakes here; the tab, its fetches and its messages are the real ones.
// ui/e2e/terminal.spec.ts drives the real xterm in a real browser.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.tsx";
import { openFlow } from "./openFlow.ts";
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
    if (url === "/api/repos") return new Response(JSON.stringify([{ github: "acme/widget", path: "/src/widget", state: "watching", live: true }]), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
}

const MODELS = ["Default", "opus", "sonnet", "haiku", "Other…"];
const REPOS_OF = { "/src/widget": "acme/widget", "/src/gadget": "acme/widget", "/wt/acme-widget/issue-7": "acme/widget", "/src/other": "acme/other", "/wt/acme-other/issue-2": "acme/other" };
const AVAILABLE = { available: true, folders: ["/src/widget", "/src/gadget", "/wt/acme-widget/issue-7"], folderRepos: REPOS_OF, command: "claude", models: MODELS };
const HIDDEN = { hidden: true };

/** Opens a Select's list by its label and returns the option names. */
async function options(label: string): Promise<string[]> {
  const box = await screen.findByRole("combobox", { name: label });
  await act(async () => { fireEvent.click(box); });
  return screen.getAllByRole("option", HIDDEN).map((o) => o.textContent!.trim());
}
async function choose(label: string, option: string) {
  const box = await screen.findByRole("combobox", { name: label });
  await act(async () => { fireEvent.click(box); });
  await act(async () => { fireEvent.click(screen.getByRole("option", { name: option, ...HIDDEN })); });
}
const command = () => screen.getByText(/^claude/, { selector: "code" }).textContent;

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
  render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
  const start = await screen.findByRole("button", { name: "Start" });
  await waitFor(() => expect(enabled(start)).toBe(true));
  fireEvent.click(start);
  await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
  return FakeSocket.all[0]!;
}

describe("F2.1a: the tab", () => {
  it("lists the watched repos' paths, shows Model Default and the command, and has Start", async () => {
    stubFetch({ ...AVAILABLE, folders: ["/src/widget", "/src/gadget"], models: ["Default"] });
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    expect(await options("Folder")).toEqual(["/src/widget", "/src/gadget"]);
    expect((await screen.findByRole("combobox", { name: "Model" })).textContent).toBe("Default");
    expect(command()).toBe("claude");
    expect(enabled(await screen.findByRole("button", { name: "Start" }))).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/terminal", expect.objectContaining({ headers: { "X-Shipit-Token": TOKEN } }));
  });
});

describe("sidebar F2.4: the Folder list is one repo's", () => {
  it("lists only the folders whose repo is the tab's, from the server's folderRepos, and starts in the first of them", async () => {
    stubFetch({ ...AVAILABLE, folders: ["/src/other", "/src/widget", "/wt/acme-other/issue-2", "/wt/acme-widget/issue-7"] });
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    expect(await options("Folder")).toEqual(["/src/widget", "/wt/acme-widget/issue-7"]);
    cleanup();
    render(<TerminalTab repo="acme/other" token={TOKEN} onRejected={() => {}} />);
    expect(await options("Folder")).toEqual(["/src/other", "/wt/acme-other/issue-2"]);
  });
});

describe("F2.1b: worktree folders and the model", () => {
  const posted = () => JSON.parse(fetchMock.mock.calls.find(([, init]) => init?.method === "POST")![1].body) as Record<string, unknown>;
  async function start() {
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
  }

  it("lists the factory's worktrees after the repos in Folder", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    expect(await options("Folder")).toEqual(["/src/widget", "/src/gadget", "/wt/acme-widget/issue-7"]);
  });

  it("offers Default, opus, sonnet, haiku and Other… in Model", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    expect(await options("Model")).toEqual(MODELS);
  });

  it("updates the command shown as the model changes: claude, claude --model opus", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    await screen.findByRole("button", { name: "Start" });
    expect(command()).toBe("claude");
    await choose("Model", "opus");
    expect(command()).toBe("claude --model opus");
    await choose("Model", "haiku");
    expect(command()).toBe("claude --model haiku");
    await choose("Model", "Default");
    expect(command()).toBe("claude");
  });

  it("posts the chosen worktree and alias, and omits the model for Default", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    await choose("Folder", "/wt/acme-widget/issue-7");
    await choose("Model", "sonnet");
    await start();
    expect(posted()).toEqual({ folder: "/wt/acme-widget/issue-7", model: "sonnet" });
  });

  it("omits the model when Default is chosen, so the server starts claude with no --model", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    await choose("Folder", "/wt/acme-widget/issue-7");
    await start();
    expect(posted()).toEqual({ folder: "/wt/acme-widget/issue-7" });
  });

  it("Other… shows a Model ID field, the command follows what is typed, and that ID is posted as typed", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    await screen.findByRole("button", { name: "Start" });
    expect(screen.queryByLabelText("Model ID")).toBeNull();
    await choose("Model", "Other…");
    expect(enabled(screen.getByRole("button", { name: "Start" }))).toBe(false); // nothing typed yet
    fireEvent.change(screen.getByLabelText("Model ID"), { target: { value: "claude-opus-5-5" } });
    expect(command()).toBe("claude --model claude-opus-5-5");
    await start();
    expect(posted()).toEqual({ folder: "/src/widget", model: "claude-opus-5-5" });
  });

  it("shows the server's refusal of a model or of a worktree with a build running, and opens no websocket", async () => {
    for (const error of ["model: Default, opus, sonnet, haiku, or a model ID", "a build is running in this worktree"]) {
      stubFetch(AVAILABLE, () => new Response(JSON.stringify({ error }), { status: error.startsWith("a build") ? 422 : 400 }));
      render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
      fireEvent.click(await screen.findByRole("button", { name: "Start" }));
      expect((await screen.findByRole("status")).textContent).toBe(error);
      cleanup();
    }
    expect(FakeSocket.all).toHaveLength(0);
  });
});

describe("F2.6b: the idle kill", () => {
  it("says the session was closed for being idle when the server reports it", async () => {
    stubFetch(AVAILABLE);
    const ws = await started();
    ws.open();
    ws.say({ type: "ready" });
    ws.say({ type: "idle" });
    ws.drop(1000);
    expect((await screen.findByRole("status")).textContent).toBe("Session ended: no input or output for 30 minutes");
    expect(enabled(screen.getByRole("button", { name: "Start" }))).toBe(true);
  });
});

describe("F2.2: Start", () => {
  it("posts the chosen folder with the token, then opens the websocket and sends the token first with the terminal's size", async () => {
    stubFetch(AVAILABLE);
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
    await choose("Folder", "/src/gadget");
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
    render(<TerminalTab repo="acme/widget" token={TOKEN} onRejected={() => {}} />);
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
    stubFetch({ available: false, reason: "Cannot find module 'node-pty'", folders: ["/src/widget"], folderRepos: REPOS_OF, command: "claude", models: ["Default"] });
    window.history.replaceState(null, "", `/#token=${TOKEN}`);
    render(<App />);
    await screen.findByRole("group", { name: "acme/widget" });
    openFlow({ repo: "acme/widget", flow: "Terminal" });
    expect((await screen.findByRole("alert")).textContent).toBe("Terminal unavailable: Cannot find module 'node-pty'");
    expect(enabled(screen.getByRole("button", { name: "Start" }))).toBe(false);
    openFlow({ flow: "Settings" });
    expect(screen.getByRole("region", { name: "Settings" })).toBeTruthy();
  });
});
