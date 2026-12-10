// Records the Create labels demo: node docs/demos/factory-repos-labels/record.ts (needs `npm run build:ui` in factory/ and ffmpeg).
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../factory/ui/node_modules/@playwright/test/index.mjs";
import { createHarness, sdlcFiles } from "../../../factory/e2e/harness/index.ts";
import { Demo } from "../../../skills/demokit/demokit.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ALL = [
  "factory:ready", "factory:blocked", "factory:building", "factory:in-review",
  "factory:request", "factory:spec", "factory:plan", "factory:tracking", "factory:question",
  "factory:answered", "factory:awaiting-approval", "factory:approved", "factory:changes-requested",
];
const h = createHarness();
const gadget = h.addRepo("gadget", sdlcFiles());
h.writeConfig(`pollIntervalSeconds: 600\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n  - github: acme/gadget\n    path: ${gadget}\n`);
h.setIssues([]);
h.setRepoLabels("acme/widget", ALL.filter((n) => n !== "factory:spec" && n !== "factory:plan"));
h.setRepoLabels("acme/gadget", ALL.filter((n) => n !== "factory:question"));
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
  await page.getByRole("tab", { name: "Repos" }).click();
  const watching = page.getByRole("region", { name: "Watching" });
  const widget = watching.getByRole("listitem").filter({ hasText: "acme/widget" });
  await widget.getByText("missing labels").waitFor({ timeout: 20_000 });
  await watching.getByRole("listitem").filter({ hasText: "acme/gadget" }).getByText("missing labels").waitFor({ timeout: 20_000 });
  const from = (Date.now() - started) / 1000;
  const demo = new Demo(page);
  await demo.caption("Two repos are missing labels the factory needs");
  await demo.pause(1800);
  await demo.click(widget.getByRole("button", { name: "Create labels" }));
  await widget.getByText("created factory:spec").waitFor();
  await demo.caption("Create labels makes this repo's missing labels, names each one, and checks the repo again");
  await demo.pause(2600);
  await demo.caption("The other repo is untouched");
  await demo.pause(1800);
  await context.close();
  const raw = await page.video()!.path();
  execFileSync("ffmpeg", ["-y", "-ss", String(from), "-i", raw, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(here, "demo.mp4")], { stdio: "ignore" });
  await browser.close();
} finally {
  await factory.stop();
  h.cleanup();
}
