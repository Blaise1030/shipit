// Terminal slice 1 (#101): open a session in a watched repo. A fake `claude` on PATH echoes what it reads and exits
// on `exit`; the real factory, the built UI, a real xterm in Chromium and a real PTY are in the loop.
import { expect, test, type Page } from "@playwright/test";
import WebSocket from "ws";
import { openFlow } from "./openFlow.ts";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function openTerminalTab(page: Page, url: string) {
  await page.goto(url);
  await openFlow(page, { repo: "acme/widget", flow: "Terminal" });
}

/** A websocket to session `id` from `origin`; resolves with how it ended. */
function ends(url: string, origin: string): Promise<{ refused: number | null; closed: number | null }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { origin });
    ws.on("unexpected-response", (_req, res) => { res.resume(); resolve({ refused: res.statusCode ?? 0, closed: null }); });
    ws.on("close", (code) => resolve({ refused: null, closed: code }));
    ws.on("error", () => {});
  });
}

test("stopping the factory ends every session and the page says it restarted", async ({ page }) => {
  h.writeConfig(`pollIntervalSeconds: 4\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  h.setIssues([]);
  const factory = h.start(["start"], { timeoutMs: 80_000 });
  try {
    await openTerminalTab(page, await factory.ui);
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByTestId("terminal")).toContainText("fake claude ready");
    const [session] = h.claudeSessions();
    await factory.stop();
    await expect(page.getByRole("status")).toHaveText("The factory restarted: open the URL it printed");
    await expect.poll(() => alive(session!.pid), { timeout: 5_000 }).toBe(false);
  } finally {
    await factory.stop();
  }
});

test("a session runs claude in the watched repo, and ends with the page; a fourth is refused; foreign pages and token-less sockets start nothing", async ({ page, browser, request }) => {
  h.writeConfig(`pollIntervalSeconds: 4\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
  h.setIssues([]);
  const factory = h.start(["start"], { timeoutMs: 80_000, env: { TABSH_SESSION_ID: "canary", AWS_SECRET_ACCESS_KEY: "canary" } });
  try {
    const url = await factory.ui;
    const origin = new URL(url).origin;
    const token = new URL(url).hash.slice("#token=".length);

    // Open the tab, pick the watched repo, Start: claude runs there and the page types to it.
    const blocked: string[] = [];
    page.on("console", (m) => { if (/Content Security Policy/.test(m.text())) blocked.push(m.text().slice(0, 120)); });
    await openTerminalTab(page, url);
    await expect(page.getByRole("combobox", { name: "Folder" })).toHaveText(h.repo);
    await expect(page.getByRole("combobox", { name: "Model" })).toHaveText("Default");
    await expect(page.getByText("claude", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Start" }).click();
    const screen = page.getByTestId("terminal");
    await expect(screen).toContainText("fake claude ready");
    await page.keyboard.type("hi");
    await page.keyboard.press("Enter");
    await expect(screen).toContainText("echo:hi");
    // The text is readable: xterm's colours reach the page past its CSP (white on the black screen), and nothing was blocked.
    await expect(screen.locator(".xterm-rows > div").first()).toHaveCSS("color", "rgb(255, 255, 255)");
    expect(blocked).toEqual([]);

    // It ran `claude` with no arguments, in the repo, with none of the factory's secrets.
    const [session] = h.claudeSessions();
    expect(session!.argv).toEqual([]);
    expect(session!.cwd).toBe(h.repo);
    expect(Object.keys(session!.env).filter((k) => /^TABSH_|^AWS_/.test(k))).toEqual([]);
    expect(session!.env.TERM).toBe("xterm-256color");
    expect(Object.values(session!.env)).not.toContain(token);

    // Closing the page ends the process within 5 seconds.
    await page.close();
    await expect.poll(() => alive(session!.pid), { timeout: 5_000 }).toBe(false);

    // `exit` ends a session on its own and the page says so.
    const again = await browser.newPage();
    await openTerminalTab(again, url);
    await again.getByRole("button", { name: "Start" }).click();
    await expect(again.getByTestId("terminal")).toContainText("fake claude ready");
    await again.keyboard.type("exit");
    await again.keyboard.press("Enter");
    await expect(again.getByRole("status")).toHaveText("Session ended (exit 0)");
    await again.close();

    // Three sessions stay open; a fourth Start gets 429.
    const open: Page[] = [];
    for (let i = 0; i < 3; i++) {
      const p = await browser.newPage();
      await openTerminalTab(p, url);
      await p.getByRole("button", { name: "Start" }).click();
      await expect(p.getByTestId("terminal")).toContainText("fake claude ready");
      open.push(p);
    }
    const fourth = await request.post(`${origin}/api/terminal`, { headers: { "X-Shipit-Token": token }, data: { folder: h.repo } });
    expect(fourth.status()).toBe(429);
    const fourthPage = await browser.newPage();
    await openTerminalTab(fourthPage, url);
    await fourthPage.getByRole("button", { name: "Start" }).click();
    await expect(fourthPage.getByRole("status")).toContainText("3 sessions are already open");
    await fourthPage.close();
    const before = h.claudeSessions().length;
    for (const p of open) await p.close();
    await expect.poll(() => h.claudeSessions().every((s) => !alive(s.pid)), { timeout: 5_000 }).toBe(true);

    // A foreign page's websocket is refused (403), and one that sends no token is closed 4401 and starts nothing.
    const made = await request.post(`${origin}/api/terminal`, { headers: { "X-Shipit-Token": token }, data: { folder: h.repo } });
    expect(made.status()).toBe(200);
    const { id } = (await made.json()) as { id: string };
    const wsUrl = `ws://${new URL(origin).host}/api/terminal/${id}`;
    expect(await ends(wsUrl, "http://evil.test")).toEqual({ refused: 403, closed: null });
    expect(await ends(wsUrl, origin)).toEqual({ refused: null, closed: 4401 });
    expect(h.claudeSessions()).toHaveLength(before);
  } finally {
    await factory.stop();
  }
});
