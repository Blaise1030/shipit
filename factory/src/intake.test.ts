import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { basename, dirname, isAbsolute } from "node:path";
import { describe, expect, it } from "vitest";
import type { CheckedImage } from "./attachments.ts";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { BodyFile, GitHub } from "./github.ts";
import { submitRequest, type IntakeDeps } from "./intake.ts";

const LABELS = { ...DEFAULT_LABELS, request: "q:request", ready: "q:ready", blocked: "q:blocked" };
const cfg = { labels: LABELS, repos: [{ github: "acme/widget", path: "/src/widget" }] } as FactoryConfig;

/** What gh did with a body file: the folder's files as it read them, and the body it made. */
interface Upload { file: string; attach: string[]; bytes: Buffer[]; bodyFile: string }

/**
 * A watched acme/widget unless `missing` names labels GitHub lacks; records every issue created. Like gh --attach, a body
 * file's `](./<name>)` reference to an attached file becomes an attachment link, unless the file's name is in `failUploads`.
 */
function deps(opts: { missing?: string[]; failUploads?: string[] } = {}) {
  const created: { repo: string; title: string; body: string; labels: string[] }[] = [];
  const uploads: Upload[] = [];
  const edits: { issue: number; add: string[]; remove: string[] }[] = [];
  const comments: { issue: number; body: string }[] = [];
  let id = 0;
  const github: Pick<GitHub, "createIssue" | "missingLabels" | "issue" | "setLabels" | "comment"> = {
    async createIssue(repo, title, text: string | BodyFile, labels) {
      let body: string;
      if (typeof text === "string") body = text;
      else {
        const bodyFile = readFileSync(text.file, "utf8");
        uploads.push({ ...text, bytes: text.attach.map((f) => readFileSync(f)), bodyFile });
        body = bodyFile;
        for (const f of text.attach) {
          if (opts.failUploads?.includes(basename(f))) continue;
          body = body.replace(`](./${basename(f)})`, `](https://github.com/user-attachments/assets/00000000-0000-0000-0000-00000000000${++id})`);
        }
      }
      created.push({ repo, title, body, labels });
      return { number: 7, url: `https://github.com/${repo}/issues/7` };
    },
    missingLabels: async (_repo, names) => names.filter((n) => opts.missing?.includes(n)),
    async issue(_repo, n) {
      const c = created.at(-1)!;
      return { number: n, title: c.title, body: c.body, createdAt: "2026-12-13T00:00:00Z", labels: c.labels, state: "OPEN" as const };
    },
    async setLabels(_repo, issue, add, remove) { edits.push({ issue, add, remove }); },
    async comment(_repo, issue, body) { comments.push({ issue, body }); },
  };
  const d: IntakeDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
  };
  return { d, created, uploads, edits, comments, github };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 2]);
const images: CheckedImage[] = [{ alt: "login bug.png", ext: "png", bytes: PNG }, { alt: "mockup.jpg", ext: "jpg", bytes: JPEG }];
const withImages = { repo: "acme/widget", title: "Fix login", text: "The error overlaps.", images };

describe("submitRequest", () => {
  it("F1.1: creates an issue titled <t> in the repo, labelled request, with <text> under ## Request, and returns its URL", async () => {
    const { d, created } = deps();
    const out = await submitRequest(cfg, { repo: "acme/widget", title: "Add dark mode", text: "Follow the system theme." }, d);
    expect(out).toEqual({ ok: true, number: 7, url: "https://github.com/acme/widget/issues/7" });
    expect(created).toHaveLength(1);
    expect(created[0]!.repo).toBe("acme/widget");
    expect(created[0]!.title).toBe("Add dark mode");
    expect(created[0]!.labels).toEqual(["q:request"]);
    expect(created[0]!.body).toBe("## Request\n\nFollow the system theme.\n");
  });

  it("F1.2: with a build model, the body also has the line Models: build <m>, before the request text", async () => {
    const { d, created } = deps();
    await submitRequest(cfg, { repo: "acme/widget", title: "T", text: "Models: build opus\nmore", buildModel: "haiku" }, d);
    // The flag's line comes first, so it wins over a Models line in the text (models.ts takes the first).
    expect(created[0]!.body).toBe("Models: build haiku\n\n## Request\n\nModels: build opus\nmore\n");
  });

  it("F1.2: refuses a build model that isn't a model name, and creates nothing", async () => {
    const { d, created } = deps();
    const out = await submitRequest(cfg, { repo: "acme/widget", title: "T", text: "x", buildModel: "opus;id" }, d);
    expect(out).toEqual({ ok: false, reason: "--build-model must be 1 to 64 letters, digits, '.', '_' or '-'" });
    expect(created).toEqual([]);
  });

  it("F1.3: refuses a repo not in shipit.yml, or one that isn't watching, saying why, and creates nothing", async () => {
    const { d, created } = deps({ missing: ["q:request"] });
    expect(await submitRequest(cfg, { repo: "acme/other", title: "T", text: "x" }, d))
      .toEqual({ ok: false, reason: "acme/other isn't in shipit.yml" });
    expect(await submitRequest(cfg, { repo: "acme/widget", title: "T", text: "x" }, d))
      .toEqual({ ok: false, reason: "acme/widget isn't watching: missing labels: q:request" });
    expect(created).toEqual([]);
  });

  it("F1.3: refuses a repo whose SDLC doc is missing or names other labels, and creates nothing", async () => {
    const { d, created } = deps();
    d.readAtCommit = async () => null;
    expect(await submitRequest(cfg, { repo: "acme/widget", title: "T", text: "x" }, d))
      .toEqual({ ok: false, reason: "acme/widget isn't watching: needs /shipit init" });
    d.readAtCommit = async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": "| Labels | ready: `other` · blocked: `q:blocked` |",
    } as Record<string, string>)[path] ?? null;
    const out = await submitRequest(cfg, { repo: "acme/widget", title: "T", text: "x" }, d);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.reason).toMatch(/^acme\/widget isn't watching: label mismatch/);
    expect(created).toEqual([]);
  });

  it("F1.3: matches the repo name ignoring case, and creates the issue under the configured name", async () => {
    const { d, created } = deps();
    await submitRequest(cfg, { repo: "Acme/Widget", title: "T", text: "x" }, d);
    expect(created[0]!.repo).toBe("acme/widget");
  });

  it("refuses a blank title or text, and creates nothing", async () => {
    const { d, created } = deps();
    expect(await submitRequest(cfg, { repo: "acme/widget", title: " ", text: "x" }, d)).toEqual({ ok: false, reason: "the title must not be empty" });
    expect(await submitRequest(cfg, { repo: "acme/widget", title: "T", text: "\n" }, d)).toEqual({ ok: false, reason: "the request text must not be empty" });
    expect(created).toEqual([]);
  });
});

describe("submitRequest with images", () => {
  it("F1.2: writes each image as <n>.<ext> and a body file with ## Images after ## Request into one folder, and creates the issue from it with --attach", async () => {
    const { d, uploads } = deps();
    await submitRequest(cfg, withImages, d);
    expect(uploads).toHaveLength(1);
    const u = uploads[0]!;
    expect(isAbsolute(u.file) && basename(u.file)).toBe("body.md");
    expect(u.attach.map((f) => [dirname(f), basename(f)])).toEqual([[dirname(u.file), "1.png"], [dirname(u.file), "2.jpg"]]);
    expect(u.bytes).toEqual([PNG, JPEG]);
    expect(u.bodyFile).toBe("## Request\n\nThe error overlaps.\n\n## Images\n\n![login bug.png](./1.png)\n![mockup.jpg](./2.jpg)\n");
  });

  it("F1.2: removes the folder once the issue is created, and when creating it fails", async () => {
    const { d, uploads, github } = deps();
    await submitRequest(cfg, withImages, d);
    expect(uploads).toHaveLength(1);
    expect(existsSync(dirname(uploads[0]!.file))).toBe(false);
    let folder = "";
    github.createIssue = async (_r, _t, body) => { folder = dirname((body as BodyFile).file); throw new Error("gh: boom"); };
    await expect(submitRequest(cfg, withImages, d)).rejects.toThrow("gh: boom");
    expect(folder).not.toBe("");
    expect(existsSync(folder)).toBe(false);
  });

  it("F1.5: creates the issue labelled request and blocked together, then removes blocked once every image has its attachment link", async () => {
    const { d, created, edits, comments } = deps();
    const out = await submitRequest(cfg, withImages, d);
    expect(created[0]!.labels).toEqual(["q:request", "q:blocked"]);
    expect(edits).toEqual([{ issue: 7, add: [], remove: ["q:blocked"] }]);
    expect(comments).toEqual([]);
    expect(out).toEqual({ ok: true, number: 7, url: "https://github.com/acme/widget/issues/7" });
  });

  it("F1.5: if removing blocked fails, the issue stays blocked and the outcome says to remove the label to start the run", async () => {
    const { d, github } = deps();
    github.setLabels = async () => { throw new Error("HTTP 502"); };
    const out = await submitRequest(cfg, withImages, d);
    expect(out).toEqual({ ok: true, number: 7, url: "https://github.com/acme/widget/issues/7", blocked: expect.stringMatching(/q:blocked.*remove the label to start the run/) });
  });

  it("F2.3: an image whose line has no attachment link is missing: blocked stays, a comment names it, and the outcome names it", async () => {
    const { d, edits, comments } = deps({ failUploads: ["2.jpg"] });
    const out = await submitRequest(cfg, withImages, d);
    expect(edits).toEqual([]);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.issue).toBe(7);
    expect(comments[0]!.body).toContain("`mockup.jpg`");
    expect(comments[0]!.body).not.toContain("login bug.png");
    expect(comments[0]!.body).toMatch(/q:blocked/);
    expect(comments[0]!.body).toMatch(/## Images/);
    expect(out).toEqual({ ok: true, number: 7, url: "https://github.com/acme/widget/issues/7", missingImages: ["mockup.jpg"], blocked: expect.stringMatching(/q:blocked.*remove the label to start the run/) });
  });

  it("F2.3: an image whose line gh dropped altogether is missing too, and the images after it keep their own names", async () => {
    const { d, github } = deps();
    github.issue = async (_repo, n) => ({ number: n, title: "t", body: "## Request\n\nx\n\n## Images\n\n![mockup.jpg](https://github.com/user-attachments/assets/00000000-0000-0000-0000-000000000009)\n", createdAt: "", labels: [], state: "OPEN" });
    const out = await submitRequest(cfg, withImages, d);
    expect(out.ok && out.missingImages).toEqual(["login bug.png"]);
  });

  it("F1.5: if the issue can't be read back to check its images, it stays blocked and the outcome says so", async () => {
    const { d, edits, github } = deps();
    github.issue = async () => { throw new Error("HTTP 502"); };
    const out = await submitRequest(cfg, withImages, d);
    expect(edits).toEqual([]);
    expect(out).toEqual({ ok: true, number: 7, url: "https://github.com/acme/widget/issues/7", blocked: expect.stringMatching(/q:blocked.*remove the label to start the run/) });
  });

  it("F2.3: if the comment can't be posted, the outcome still names the missing image", async () => {
    const { d, github } = deps({ failUploads: ["1.png"] });
    github.comment = async () => { throw new Error("HTTP 502"); };
    const out = await submitRequest(cfg, withImages, d);
    expect(out.ok && out.missingImages).toEqual(["login bug.png"]);
  });

  it("F1.3: no images (none, or an empty list) creates the issue as today: a text body, only request, and nothing read back or relabelled", async () => {
    for (const extra of [{}, { images: [] }]) {
      const { d, created, uploads, edits } = deps();
      const out = await submitRequest(cfg, { repo: "acme/widget", title: "T", text: "x", ...extra }, d);
      expect(out).toEqual({ ok: true, number: 7, url: "https://github.com/acme/widget/issues/7" });
      expect(uploads).toEqual([]);
      expect(created[0]!.body).toBe("## Request\n\nx\n");
      expect(created[0]!.labels).toEqual(["q:request"]);
      expect(edits).toEqual([]);
    }
  });

  it("the repo check: refuses an unwatched repo before writing or uploading anything", async () => {
    const { d, uploads, created } = deps({ missing: ["q:request"] });
    expect((await submitRequest(cfg, withImages, d)).ok).toBe(false);
    expect(uploads).toEqual([]);
    expect(created).toEqual([]);
  });
});

describe("submitRequest with images: what's left on the issue and in the log when it stays blocked", () => {
  it("F1.5: if the issue can't be read back, it says so on the issue too, and warns", async () => {
    const { d, github, comments } = deps();
    const warned: string[] = [];
    d.warn = (m) => warned.push(m);
    github.issue = async () => { throw new Error("HTTP 502"); };
    await submitRequest(cfg, withImages, d);
    expect(comments).toEqual([{ issue: 7, body: expect.stringMatching(/q:blocked.*remove the label to start the run/) }]);
    expect(warned).toEqual([expect.stringMatching(/^acme\/widget#7 .*q:blocked/)]);
  });

  it("F1.5: if removing blocked fails, it says so on the issue too, and warns", async () => {
    const { d, github, comments } = deps();
    const warned: string[] = [];
    d.warn = (m) => warned.push(m);
    github.setLabels = async () => { throw new Error("HTTP 502"); };
    await submitRequest(cfg, withImages, d);
    expect(comments).toEqual([{ issue: 7, body: expect.stringMatching(/q:blocked.*remove the label to start the run/) }]);
    expect(warned).toEqual([expect.stringMatching(/^acme\/widget#7 .*q:blocked/)]);
  });

  it("F2.3: if the comment naming the missing images can't be posted, it warns with their names", async () => {
    const { d, github } = deps({ failUploads: ["2.jpg"] });
    const warned: string[] = [];
    d.warn = (m) => warned.push(m);
    github.comment = async () => { throw new Error("HTTP 502"); };
    await submitRequest(cfg, withImages, d);
    expect(warned).toContainEqual(expect.stringMatching(/^acme\/widget#7(?=.*mockup\.jpg)(?=.*HTTP 502)/));
  });

  it("refuses a temporary folder whose path has '#', which gh --attach reads as the start of alt text, before creating anything", async () => {
    const { d, created } = deps();
    const root = mkdtempSync(join(tmpdir(), "a#b-"));
    try {
      d.tmpRoot = root;
      await expect(submitRequest(cfg, withImages, d)).rejects.toThrow(/'#'/);
      expect(created).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
