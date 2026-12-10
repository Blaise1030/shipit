// Records the New request demo: node docs/demos/request-form/record.ts (needs `npm run build:ui` and ffmpeg).
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../factory/ui/node_modules/@playwright/test/index.mjs";
import { createHarness } from "../../../factory/e2e/harness/index.ts";
import { Demo } from "/Users/blaise/.claude/plugins/cache/shipit/shipit/0.6.0/skills/demokit/demokit.ts";

const here = dirname(fileURLToPath(import.meta.url));
const w = "acme/widget";
const h = createHarness();
h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 1\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
h.setIssues([{ repo: w, number: 6, title: "older", state: "CLOSED", labels: [] }]);
const release = join(h.root, "release");
h.setClaude({ result: "BLOCKED: held", holdUntil: release });
const factory = h.start(["start"], { timeoutMs: 120_000 });
const tmp = mkdtempSync(join(tmpdir(), "demo-"));
try {
  const url = await factory.ui;
  const vp = { width: 1280, height: 720 };
  const browser = await chromium.launch();
  const started = Date.now();
  const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, reducedMotion: "no-preference", recordVideo: { dir: tmp, size: vp } });
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole("tab", { name: "New request" }).click();
  const form = page.getByRole("tabpanel", { name: "New request" });
  await form.getByLabel("Title").waitFor();
  const from = (Date.now() - started) / 1000;
  const demo = new Demo(page);
  await demo.caption("Send a request and pick the build model from a list");
  await demo.type(form.getByLabel("Title"), "Add dark mode");
  await demo.type(form.getByLabel("Request"), "Follow the system theme.");
  await demo.click(form.getByRole("combobox", { name: "Build model" }));
  await demo.pause(800);
  await demo.click(page.getByRole("option", { name: "opus" }));
  await demo.click(form.getByRole("button", { name: "Send request" }));
  await form.getByRole("link", { name: "#7" }).waitFor();
  await demo.caption("The new issue's link shows at once");
  await demo.pause(1200);
  await demo.click(page.getByRole("tab", { name: "Graph" }));
  await page.getByRole("tabpanel", { name: "Graph" }).getByRole("listitem").filter({ hasText: "#7 Add dark mode" }).waitFor();
  await demo.caption("And a new row appears in the graph");
  await demo.pause(1500);
  await context.close();
  const raw = await page.video()!.path();
  execFileSync("ffmpeg", ["-y", "-ss", String(from), "-i", raw, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(here, "demo.mp4")], { stdio: "ignore" });
  await browser.close();
} finally {
  writeFileSync(release, "");
  await factory.stop();
  h.cleanup();
}
