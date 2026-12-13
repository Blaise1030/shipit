// Images on a request, slice 1 (#148): the owner adds images to the New request form (file picker, drop, paste), removes
// one and sends → the fake gh gets one `issue create --body-file … --attach …` with request and blocked, the issue's
// `## Images` has an attachment link per image in the order added, blocked is removed and the form is empty. No images: as
// today. A failed upload: the form names it, the issue stays blocked with a comment, and no run starts until the label goes.
// An SVG or a text file named .png posted to the API: 400 naming it, and no issue.
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openNewRequest } from "./openRequest.ts";
import { createHarness, type Harness } from "../../e2e/harness/index.ts";

const w = "acme/widget";
const LINK = /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/;

// Tiny real images; a trailing byte tells two PNGs apart (decoders ignore it).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const png = (n: number) => Buffer.concat([PNG, Buffer.from([n])]);
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYzLjI0LjEwMAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABgEBAQAAAAAAAAAAAAAAAAAABgcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAACAAIDASIAAhEAAxEA/9oADAMBAAIRAxEAPwCLAE1/f//Z", "base64");
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

interface Picked { name: string; mimeType: string; buffer: Buffer }

/** Drops `file` onto the Images field, as a drag from the desktop does. */
async function drop(page: Page, field: Locator, file: Picked): Promise<void> {
  const dataTransfer = await page.evaluateHandle(({ name, mimeType, b64 }) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: mimeType }));
    return dt;
  }, { name: file.name, mimeType: file.mimeType, b64: file.buffer.toString("base64") });
  await field.dispatchEvent("dragover", { dataTransfer });
  await field.dispatchEvent("drop", { dataTransfer });
}

/** Pastes `file` into `target`, as a screenshot pasted from the clipboard. */
async function paste(target: Locator, file: Picked): Promise<void> {
  await target.evaluate((el, { name, mimeType, b64 }) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: mimeType }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { name: file.name, mimeType: file.mimeType, b64: file.buffer.toString("base64") });
}

const flagValues = (argv: string[], name: string) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]!] : a.startsWith(`${name}=`) ? [a.slice(name.length + 1)] : []));

let h: Harness;
test.beforeEach(() => {
  h = createHarness();
});
test.afterEach(() => h.cleanup());

test("images picked, dropped and pasted reach the issue through gh --attach; a failed upload keeps the issue blocked; the API refuses an SVG or a fake PNG", async ({ page, request }) => {
  h.writeConfig(`pollIntervalSeconds: 2\nconcurrency: 4\nrepos:\n  - github: ${w}\n    path: ${h.repo}\n`);
  // Each run holds, so a started run stays visible in the fake claude's calls.
  const release = join(h.root, "release");
  h.setClaude({ result: "BLOCKED: held", holdUntil: release });
  const creates = () => h.calls("gh").filter((c) => c.argv[0] === "issue" && c.argv[1] === "create");
  const runsOf = (n: number) => h.calls("claude").filter((c) => c.argv.some((a) => a.startsWith(`/buildit #${n}`)));
  const issue = (n: number) => h.issues().find((i) => i.repo === w && i.number === n)!;

  test.setTimeout(180_000);
  const factory = h.start(["start"], { timeoutMs: 170_000 });
  try {
    const url = await factory.ui;
    await page.goto(url);
    const form = await openNewRequest(page, w, { timeout: 15_000 });
    const images = form.getByRole("group", { name: "Images" });

    // F1.1: two PNGs from the file picker, a JPEG dropped on the field, a GIF pasted into the request text; then remove one.
    await expect(images.getByLabel("Images")).toBeAttached();
    await images.getByLabel("Images").setInputFiles([
      { name: "login-bug.png", mimeType: "image/png", buffer: png(1) },
      { name: "unused.png", mimeType: "image/png", buffer: png(2) },
    ]);
    await drop(page, images, { name: "mockup.jpg", mimeType: "image/jpeg", buffer: JPEG });
    await form.getByLabel("Title").fill("Fix the login page");
    await form.getByLabel("Request").fill("The error overlaps the button.");
    await paste(form.getByLabel("Request"), { name: "spinner.gif", mimeType: "image/gif", buffer: GIF });
    for (const name of ["login-bug.png", "unused.png", "mockup.jpg", "spinner.gif"]) {
      await expect(images.getByRole("img", { name })).toBeVisible();
      await expect(images.getByText(name, { exact: true })).toBeVisible();
      // The thumbnail shows the image itself, not a broken image's alt text.
      await expect.poll(() => images.getByRole("img", { name }).evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    }
    await images.getByRole("button", { name: "Remove unused.png" }).click();
    await expect(images.getByRole("img")).toHaveCount(3);
    await form.getByRole("button", { name: "Send request" }).click();
    await expect(form.getByRole("link", { name: "#1" })).toBeVisible({ timeout: 15_000 });

    // F1.2, F1.5: one issue create, with absolute --body-file and --attach paths named 1.<ext>…, labelled request and blocked.
    expect(creates()).toHaveLength(1);
    const argv = creates()[0]!.argv;
    const [bodyFile] = flagValues(argv, "--body-file");
    expect(bodyFile && isAbsolute(bodyFile)).toBe(true);
    const attached = flagValues(argv, "--attach");
    expect(attached.every((p) => isAbsolute(p))).toBe(true);
    expect(attached.map((p) => p.split("/").at(-1))).toEqual(["1.png", "2.jpg", "3.gif"]);
    expect(flagValues(argv, "--label")).toEqual(["factory:request,factory:blocked"]);

    // F1.2: ## Images after ## Request, an attachment link per image in the order added, the file's name as alt text.
    const body = issue(1).body!;
    expect(body.indexOf("## Request")).toBeLessThan(body.indexOf("## Images"));
    const lines = [...body.slice(body.indexOf("## Images")).matchAll(/^!\[([^\]]*)\]\(([^)]*)\)$/gm)].map((m) => ({ alt: m[1], link: m[2]! }));
    expect(lines.map((l) => l.alt)).toEqual(["login-bug.png", "mockup.jpg", "spinner.gif"]);
    expect(lines.every((l) => LINK.test(l.link))).toBe(true);
    const uploaded = h.attachments();
    expect(lines.map((l) => uploaded[l.link])).toEqual([png(1), JPEG, GIF]);

    // F1.5: blocked removed once every image has its link; F1.4: the form is empty again.
    expect(issue(1).labels).not.toContain("factory:blocked");
    await expect(form.getByLabel("Title")).toHaveValue("");
    await expect(form.getByLabel("Request")).toHaveValue("");
    await expect(images.getByRole("img")).toHaveCount(0);

    // F1.3: no images, as today: no --attach, no ## Images, only request.
    await form.getByLabel("Title").fill("No pictures");
    await form.getByLabel("Request").fill("Just words.");
    await form.getByRole("button", { name: "Send request" }).click();
    await expect(form.getByRole("link", { name: "#2" })).toBeVisible({ timeout: 15_000 });
    expect(flagValues(creates()[1]!.argv, "--attach")).toEqual([]);
    expect(issue(2).body).not.toContain("## Images");
    expect(issue(2).labels).toEqual(["factory:request"]);

    // F2.3: one of two uploads fails. The form shows the issue and the missing image; the issue keeps blocked and gets a comment.
    h.failUploads([png(4)]);
    await images.getByLabel("Images").setInputFiles([
      { name: "works.png", mimeType: "image/png", buffer: png(3) },
      { name: "broken.png", mimeType: "image/png", buffer: png(4) },
    ]);
    await form.getByLabel("Title").fill("Half uploaded");
    await form.getByLabel("Request").fill("One image fails.");
    await form.getByRole("button", { name: "Send request" }).click();
    await expect(form.getByRole("link", { name: "#3" })).toBeVisible({ timeout: 15_000 });
    await expect(form.getByRole("status")).toContainText("broken.png");
    await expect(form.getByRole("status")).not.toContainText("works.png");
    expect(issue(3).labels).toEqual(["factory:request", "factory:blocked"]);
    expect(issue(3).comments).toEqual([expect.stringContaining("broken.png")]);
    expect(issue(3).body).toMatch(/^!\[works\.png\]\(https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}\)$/m);

    // F1.5, F2.3: no run starts for it across two polls (each poll writes its time to the status file); removing blocked starts it.
    const lastPoll = () => (JSON.parse(readFileSync(join(h.home, ".shipit", "status.json"), "utf8")) as { lastPollAt: string | null }).lastPollAt;
    const polled = new Set([lastPoll()]);
    await expect.poll(() => polled.add(lastPoll()).size, { timeout: 60_000, intervals: [200] }).toBeGreaterThanOrEqual(3);
    expect(runsOf(3)).toEqual([]);
    expect(h.exec("gh", ["issue", "edit", "3", "-R", w, "--remove-label", "factory:blocked"]).code).toBe(0);
    await expect.poll(() => runsOf(3).length, { timeout: 60_000 }).toBe(1);

    // F2.2: an SVG, and a text file named .png, straight to the API: 400 naming the image, and no issue create.
    const origin = new URL(url).origin;
    const token = new URL(url).hash.slice("#token=".length);
    const before = creates().length;
    const svg = await request.post(`${origin}/api/requests`, {
      headers: { "X-Shipit-Token": token },
      data: { repo: w, title: "T", text: "x", images: [{ name: "logo.svg", data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64") }] },
    });
    expect(svg.status()).toBe(400);
    expect(((await svg.json()) as { error: string }).error).toBe("logo.svg: not a PNG, JPEG, GIF or WebP image");
    const text = await request.post(`${origin}/api/requests`, {
      headers: { "X-Shipit-Token": token },
      data: { repo: w, title: "T", text: "x", images: [{ name: "notes.png", data: Buffer.from("just some text").toString("base64") }] },
    });
    expect(text.status()).toBe(400);
    expect(((await text.json()) as { error: string }).error).toBe("notes.png: not a PNG, JPEG, GIF or WebP image");
    expect(creates()).toHaveLength(before);
  } finally {
    writeFileSync(release, ""); // let the held runs end, so stop() returns
    await factory.stop();
  }
});
