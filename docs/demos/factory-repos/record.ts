// Records the Repos tab demo: node docs/demos/factory-repos/record.ts (needs `npm run build:ui` in factory/ and ffmpeg).
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../factory/ui/node_modules/@playwright/test/index.mjs";
import { createHarness, sdlcFiles } from "../../../factory/e2e/harness/index.ts";
import { Demo } from "../../../skills/demokit/demokit.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const h = createHarness();
h.writeConfig(`pollIntervalSeconds: 600\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
h.setIssues([]);
h.setGithubRepos({
  orgs: ["acme-org"],
  repos: {
    "factory-bot": [{ nameWithOwner: "acme/widget", pushedAt: ago(1) }, { nameWithOwner: "factory-bot/notes", pushedAt: ago(30) }],
    "acme-org": [{ nameWithOwner: "acme-org/gadget", pushedAt: ago(3) }],
  },
});
const gadget = h.addRepo("gadget", sdlcFiles());
h.exec("git", ["-C", gadget, "remote", "set-url", "origin", "https://github.com/acme-org/gadget.git"]);
h.exec("git", ["-C", gadget, "config", `url.${join(h.root, "gadget.git")}.insteadOf`, "https://github.com/acme-org/gadget.git"]);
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
  const others = page.getByRole("region", { name: "Your repositories" });
  await watching.getByText("watching", { exact: true }).waitFor({ timeout: 20_000 });
  await others.getByRole("listitem").first().waitFor();
  const from = (Date.now() - started) / 1000;
  const demo = new Demo(page);
  await demo.caption("The Repos tab lists what the factory watches, and your other GitHub repos");
  await demo.pause(1800);
  await demo.type(others.getByRole("searchbox", { name: "Search your repositories" }), "gad");
  await demo.caption("Search narrows the list in the page");
  await demo.pause(1000);
  await demo.click(others.getByRole("button", { name: "Add" }));
  await demo.caption("Add asks for the folder of your clone, in the row");
  await demo.type(others.getByLabel("Local folder"), gadget, { delay: 15 });
  await demo.click(others.getByRole("button", { name: "Confirm" }));
  await watching.getByText("acme-org/gadget").waitFor();
  await demo.caption("The server checks the clone's origin, writes shipit.yml and checks the repo");
  await demo.pause(2200);
  await context.close();
  const raw = await page.video()!.path();
  execFileSync("ffmpeg", ["-y", "-ss", String(from), "-i", raw, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(here, "demo.mp4")], { stdio: "ignore" });
  await browser.close();
} finally {
  await factory.stop();
  h.cleanup();
}
