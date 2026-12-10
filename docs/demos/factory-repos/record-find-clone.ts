// Records the find-the-clone demo (slice 2 of the Repos tab): node docs/demos/factory-repos/record-find-clone.ts
// (needs `npm run build:ui` in factory/ and ffmpeg). Writes demo-find-clone.mp4 beside it.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../factory/ui/node_modules/@playwright/test/index.mjs";
import { createHarness } from "../../../factory/e2e/harness/index.ts";
import { Demo } from "../../../skills/demokit/demokit.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const h = createHarness();
h.writeConfig(`pollIntervalSeconds: 600\nconcurrency: 1\nrepos:\n  - github: acme/widget\n    path: ${h.repo}\n`);
h.setIssues([]);
h.setGithubRepos({
  repos: { "factory-bot": [{ nameWithOwner: "factory-bot/gadget", pushedAt: ago(1) }, { nameWithOwner: "factory-bot/notes", pushedAt: ago(2) }] },
  exists: ["big-org/unlisted"],
});
/** `~/Developer/<name>`: a clone whose origin is `github`. */
function clone(name: string, github: string): string {
  const path = join(h.home, "Developer", name);
  mkdirSync(path, { recursive: true });
  h.exec("git", ["init", "-q", path]);
  h.exec("git", ["-C", path, "remote", "add", "origin", `https://github.com/${github}.git`]);
  return path;
}
clone("gadget", "factory-bot/gadget");
clone("notes", "factory-bot/notes");
clone("notes-copy", "factory-bot/notes");
clone("unlisted", "big-org/unlisted");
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
  await others.getByRole("listitem").first().waitFor({ timeout: 20_000 });
  const from = (Date.now() - started) / 1000;
  const demo = new Demo(page);
  const row = (name: string) => others.getByRole("listitem").filter({ hasText: name });
  const answered = () => page.waitForResponse((r) => r.url().includes("/api/clones"));

  await demo.caption("Add looks for your clone, so the folder is already filled in");
  let reply = answered();
  await demo.click(row("factory-bot/gadget").getByRole("button", { name: "Add" }));
  await reply;
  await others.getByLabel("Local folder").waitFor();
  await demo.pause(1800);
  await demo.click(others.getByRole("button", { name: "Confirm" }));
  await watching.getByText("factory-bot/gadget").waitFor();
  await demo.pause(1000);

  await demo.caption("With two clones it can't tell which you mean, so it leaves the folder empty");
  reply = answered();
  await demo.click(row("factory-bot/notes").getByRole("button", { name: "Add" }));
  await reply;
  await others.getByLabel("Local folder").waitFor();
  await demo.pause(2200);
  await demo.click(others.getByRole("button", { name: "Cancel" }));

  await demo.caption("A repo the list doesn't show: type its owner/name");
  await demo.type(others.getByRole("searchbox", { name: "Search your repositories" }), "big-org/unlisted");
  reply = answered();
  await demo.click(others.getByRole("button", { name: "Add big-org/unlisted" }));
  await reply;
  await others.getByLabel("Local folder").waitFor();
  await demo.pause(1500);
  await demo.click(others.getByRole("button", { name: "Confirm" }));
  await watching.getByText("big-org/unlisted").waitFor();
  await demo.caption("GitHub confirmed it exists, and it is watched");
  await demo.pause(2000);
  await context.close();
  const raw = await page.video()!.path();
  execFileSync("ffmpeg", ["-y", "-ss", String(from), "-i", raw, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(here, "demo-find-clone.mp4")], { stdio: "ignore" });
  await browser.close();
} finally {
  await factory.stop();
  h.cleanup();
}
