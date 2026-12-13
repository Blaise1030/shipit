// Records the images-on-a-request demo: node docs/demos/request-images/record.ts (needs `npm run build:ui` in factory/ and ffmpeg).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../factory/ui/node_modules/@playwright/test/index.mjs";
import { createHarness } from "../../../factory/e2e/harness/index.ts";
import { Demo } from "/Users/blaise/.claude/skills/showit/showit.ts";

const here = dirname(fileURLToPath(import.meta.url));
const w = "acme/widget";
const tmp = mkdtempSync(join(tmpdir(), "demo-"));

// Sample images: ffmpeg's test patterns, as a screenshot, a photo and an animation would be.
const make = (name: string, src: string) => {
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", src, "-frames:v", "1", join(tmp, name)], { stdio: "ignore" });
  return { name, buffer: readFileSync(join(tmp, name)) };
};
const shot = make("login-error.png", "testsrc2=size=320x200");
const extra = make("old-draft.png", "smptebars=size=320x200");
const mockup = make("mockup.jpg", "mandelbrot=size=320x200");
const spinner = make("spinner.gif", "rgbtestsrc=size=320x200");

const h = createHarness();
h.writeConfig(`pollIntervalSeconds: 3\nconcurrency: 2\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
const release = join(h.root, "release");
h.setClaude({ result: "BLOCKED: held", holdUntil: release });
const factory = h.start(["start"], { timeoutMs: 120_000 });
try {
  const url = await factory.ui;
  const vp = { width: 1280, height: 720 };
  const browser = await chromium.launch();
  const started = Date.now();
  const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, reducedMotion: "no-preference", recordVideo: { dir: tmp, size: vp } });
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole("group", { name: w, exact: true }).getByRole("button", { name: "+ New request", exact: true }).click({ timeout: 15_000 });
  const form = page.getByRole("region", { name: `${w} · New request`, exact: true });
  const images = form.getByRole("group", { name: "Images" });
  await form.getByLabel("Title").waitFor();
  const from = (Date.now() - started) / 1000;
  const demo = new Demo(page);

  await demo.caption("Add screenshots and mockups to a request");
  await demo.type(form.getByLabel("Title"), "Fix the login error");
  await demo.type(form.getByLabel("Request"), "The error message overlaps the Sign in button.");
  await demo.caption("Choose files…");
  await demo.moveTo(images.getByLabel("Images"));
  await images.getByLabel("Images").setInputFiles([
    { name: shot.name, mimeType: "image/png", buffer: shot.buffer },
    { name: extra.name, mimeType: "image/png", buffer: extra.buffer },
  ]);
  await images.getByRole("img", { name: extra.name }).waitFor();
  await demo.pause(900);
  await demo.caption("…drop them on the field…");
  const dropped = await page.evaluateHandle(({ name, b64 }) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: "image/jpeg" }));
    return dt;
  }, { name: mockup.name, b64: mockup.buffer.toString("base64") });
  await images.dispatchEvent("dragover", { dataTransfer: dropped });
  await images.dispatchEvent("drop", { dataTransfer: dropped });
  await images.getByRole("img", { name: mockup.name }).waitFor();
  await demo.pause(900);
  await demo.caption("…or paste one anywhere in the form");
  await demo.moveTo(form.getByLabel("Request"));
  await form.getByLabel("Request").evaluate((el, { name, b64 }) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: "image/gif" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { name: spinner.name, b64: spinner.buffer.toString("base64") });
  await images.getByRole("img", { name: spinner.name }).waitFor();
  await demo.zoomTo(images);
  await demo.pause(1200);
  await demo.caption("Remove one you don't want");
  await demo.click(images.getByRole("button", { name: `Remove ${extra.name}` }));
  await demo.pause(1000);
  await demo.zoomOut();
  await demo.caption("Send: gh uploads them to the new issue");
  await demo.click(form.getByRole("button", { name: "Send request" }));
  await form.getByRole("link", { name: "#1" }).waitFor({ timeout: 15_000 });
  await demo.zoomTo(form.getByRole("status"));
  await demo.pause(1500);
  await demo.zoomOut();

  h.failUploads([mockup.buffer]);
  await demo.caption("If an upload fails, the form says which one");
  await form.getByLabel("Title").fill("Match the mockup");
  await form.getByLabel("Request").fill("Make the page look like this.");
  await images.getByLabel("Images").setInputFiles([{ name: shot.name, mimeType: "image/png", buffer: shot.buffer }, { name: mockup.name, mimeType: "image/jpeg", buffer: mockup.buffer }]);
  await images.getByRole("img", { name: mockup.name }).waitFor();
  await demo.click(form.getByRole("button", { name: "Send request" }));
  await form.getByRole("status").getByText(mockup.name, { exact: false }).waitFor({ timeout: 15_000 });
  await demo.zoomTo(form.getByRole("status"));
  await demo.caption("The issue stays blocked until you remove the label");
  await demo.pause(2500);
  await context.close();
  const raw = await page.video()!.path();
  execFileSync("ffmpeg", ["-y", "-ss", String(from), "-i", raw, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(here, "demo.mp4")], { stdio: "ignore" });
  await browser.close();
  const issue = h.issues().find((i) => i.number === 1)!;
  console.log(`#1 labels: ${issue.labels.join(", ")}\n${issue.body}`);
} finally {
  writeFileSync(release, "");
  await factory.stop();
  h.cleanup();
}
