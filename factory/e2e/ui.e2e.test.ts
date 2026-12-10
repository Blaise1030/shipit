// F1.1, F1.9 through the real CLI: start serves the UI on the configured port and prints its URL
// with a token that is new on every start.
import { createServer } from "node:net";
import { request } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

/** A port nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    }).on("error", reject);
  });
}

function status(url: string, token: string): Promise<number> {
  return new Promise((resolve, reject) => {
    request(url, { headers: { "X-Shipit-Token": token } }, (res) => { res.resume(); resolve(res.statusCode!); }).on("error", reject).end();
  });
}

describe("start serves the UI", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  it("F1.1, F1.9: listens on ui.port and prints its URL with a new 64-hex token on every start", async () => {
    const port = await freePort();
    h.writeConfig(`repos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    // writeConfig sets ui.port: 0; this test names a port instead.
    h.exec("sed", ["-i.bak", `s/^  port: 0$/  port: ${port}/`, `${h.home}/.shipit/shipit.yml`]);

    const tokens: string[] = [];
    for (let i = 0; i < 2; i++) {
      const factory = h.start(["start"], { timeoutMs: 20_000 });
      try {
        const url = await factory.ui;
        expect(url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/#token=[0-9a-f]{64}$`));
        const token = url.slice(url.indexOf("#token=") + "#token=".length);
        expect(await status(`http://127.0.0.1:${port}/api/state`, token)).toBe(200);
        tokens.push(token);
      } finally {
        await factory.stop();
      }
    }
    expect(tokens[1]).not.toBe(tokens[0]);
  });

  it("F1.9: with ui.port 0, prints the free port it got", async () => {
    h.writeConfig(`repos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
    const factory = h.start(["start"], { timeoutMs: 20_000 });
    try {
      const url = await factory.ui;
      const port = Number(new URL(url).port);
      expect(port).toBeGreaterThan(0);
      expect(port).not.toBe(4870);
      expect(await status(`http://127.0.0.1:${port}/api/state`, url.split("#token=")[1]!)).toBe(200);
    } finally {
      await factory.stop();
    }
  });
});
