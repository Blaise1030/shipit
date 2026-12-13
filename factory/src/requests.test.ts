import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { parseImages } from "./attachments.ts";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { BodyFile, GitHub } from "./github.ts";
import { BUILD_MODELS } from "./models.ts";
import { createFactory } from "./poll.ts";
import { createRequest } from "./requests.ts";

const cfg = { labels: DEFAULT_LABELS, repos: [{ github: "acme/widget", path: "/src/widget" }, { github: "acme/gadget", path: "/src/gadget" }] } as FactoryConfig;

/** A factory whose acme/widget is watching and whose acme/gadget lacks its labels; records every issue created. */
function setup(opts: { failUploads?: string[]; failEdit?: boolean } = {}) {
  const created: { repo: string; title: string; body: string; labels: string[]; attached: Buffer[] }[] = [];
  const edits: { add: string[]; remove: string[] }[] = [];
  const comments: string[] = [];
  const github = {
    // Like gh --attach: a body file's reference to an attached file becomes an attachment link, unless its upload fails.
    async createIssue(repo: string, title: string, text: string | BodyFile, labels: string[]) {
      let body = typeof text === "string" ? text : readFileSync(text.file, "utf8");
      const attached = typeof text === "string" ? [] : text.attach.map((f) => readFileSync(f));
      if (typeof text !== "string") {
        text.attach.forEach((f, i) => {
          if (!opts.failUploads?.includes(basename(f))) body = body.replace(`](./${basename(f)})`, `](https://github.com/user-attachments/assets/00000000-0000-0000-0000-00000000000${i})`);
        });
      }
      created.push({ repo, title, body, labels, attached });
      return { number: 12, url: `https://github.com/${repo}/issues/12` };
    },
    issue: async (_repo: string, n: number) => ({ number: n, title: "", body: created.at(-1)!.body, createdAt: "", labels: [], state: "OPEN" }),
    async setLabels(_repo: string, _n: number, add: string[], remove: string[]) {
      if (opts.failEdit) throw new Error("HTTP 502");
      edits.push({ add, remove });
    },
    async comment(_repo: string, _n: number, body: string) { comments.push(body); },
    missingLabels: async (repo: string, names: string[]) => (repo === "acme/gadget" ? names : []),
  } as unknown as GitHub;
  const f = createFactory(cfg, {
    github,
    startRun: () => { throw new Error("no runs"); },
    fetchDefaultTip: async () => "abc",
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${DEFAULT_LABELS.ready}\` · blocked: \`${DEFAULT_LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async () => "created", log: () => {}, warn: () => {},
  });
  return { f, created, edits, comments };
}

const ok = { repo: "acme/widget", title: "Add dark mode", text: "Follow the system theme." };

describe("the build model list", () => {
  it("F1.1: is haiku, sonnet, opus, fable, the one list every name check and the form read", () => {
    expect([...BUILD_MODELS]).toEqual(["haiku", "sonnet", "opus", "fable"]);
  });
});

describe("POST /api/requests", () => {
  it("P3-F4.2 and F1.2: creates the issue through submitRequest and answers its number and link; the model becomes the Models: line", async () => {
    const { f, created } = setup();
    const reply = await createRequest(f, { ...ok, buildModel: "opus" });
    expect(reply).toEqual({ status: 201, body: { number: 12, url: "https://github.com/acme/widget/issues/12" } });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ repo: "acme/widget", title: "Add dark mode", labels: [DEFAULT_LABELS.request] });
    expect(created[0]!.body).toBe("Models: build opus\n\n## Request\n\nFollow the system theme.\n");
  });

  it("F1.2: with no model (Repo default) the issue has no Models: line", async () => {
    const { f, created } = setup();
    expect((await createRequest(f, ok)).status).toBe(201);
    expect(created[0]!.body).toBe("## Request\n\nFollow the system theme.\n");
  });

  it("F1.3: a model outside the list answers 400 naming buildModel, even one that is a valid model name, and creates nothing", async () => {
    const { f, created } = setup();
    for (const buildModel of ["gpt-5", "claude-opus-5-5", "", "Opus", 7, null]) {
      const reply = await createRequest(f, { ...ok, buildModel });
      expect(reply, String(buildModel)).toEqual({ status: 400, body: { error: expect.stringMatching(/^buildModel: /) } });
    }
    expect(created).toEqual([]);
  });

  it("P3-F4.3: an empty or missing title or text answers 400 naming the field, and creates nothing", async () => {
    const { f, created } = setup();
    for (const [field, value] of [["title", ""], ["title", "  "], ["title", undefined], ["text", ""], ["text", " \n"], ["text", 5], ["repo", undefined]] as const) {
      const reply = await createRequest(f, { ...ok, [field]: value });
      expect(reply, `${field}=${String(value)}`).toEqual({ status: 400, body: { error: expect.stringMatching(new RegExp(`^${field}: `)) } });
    }
    expect((await createRequest(f, "nope")).status).toBe(400);
    expect((await createRequest(f, null)).status).toBe(400);
    expect(created).toEqual([]);
  });

  it("P3-F4.4: a repo submitRequest refuses answers 422 with its reason, and creates nothing", async () => {
    const { f, created } = setup();
    const gadget = await createRequest(f, { ...ok, repo: "acme/gadget" });
    expect(gadget.status).toBe(422);
    expect(gadget.body).toEqual({ error: expect.stringMatching(/^acme\/gadget isn't watching: /) });
    expect(await createRequest(f, { ...ok, repo: "acme/other" })).toEqual({ status: 422, body: { error: "acme/other isn't in shipit.yml" } });
    expect(created).toEqual([]);
  });

  it("answers 502 with the first line of a gh failure", async () => {
    const { f } = setup();
    f.github.createIssue = async () => { throw new Error("gh: boom\nmore"); };
    expect(await createRequest(f, ok)).toEqual({ status: 502, body: { error: "gh: boom" } });
  });
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const GIF = Buffer.from("GIF89a\x01\x00", "latin1");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const img = (name: string, bytes: Buffer) => ({ name, data: bytes.toString("base64") });
const ATTACHMENT = /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/;

describe("POST /api/requests with images", () => {
  it("F1.2, F1.5: uploads the images with the issue, labelled request and blocked, then removes blocked; answers 201 with the issue alone", async () => {
    const { f, created, edits } = setup();
    const reply = await createRequest(f, { ...ok, images: [img("login-bug.png", PNG), img("spinner.gif", GIF)] });
    expect(reply).toEqual({ status: 201, body: { number: 12, url: "https://github.com/acme/widget/issues/12" } });
    expect(created).toHaveLength(1);
    expect(created[0]!.labels).toEqual([DEFAULT_LABELS.request, DEFAULT_LABELS.blocked]);
    expect(created[0]!.attached).toEqual([PNG, GIF]);
    const body = created[0]!.body;
    expect(body.indexOf("## Request")).toBeLessThan(body.indexOf("## Images"));
    const lines = parseImages(body);
    expect(lines.map((l) => l.alt)).toEqual(["login-bug.png", "spinner.gif"]);
    expect(lines.every((l) => ATTACHMENT.test(l.link))).toBe(true);
    expect(edits).toEqual([{ add: [], remove: [DEFAULT_LABELS.blocked] }]);
  });

  it("F2.2: a valid image's hostile file name reaches the issue only as safe alt text", async () => {
    const { f, created } = setup();
    expect((await createRequest(f, { ...ok, images: [img("a](https://example.com)`\n.png", PNG)] })).status).toBe(201);
    expect(created[0]!.body).toMatch(/^!\[a__https___example\.com___\.png\]\(https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}\)$/m);
    expect(created[0]!.body).not.toContain("example.com)");
  });

  it("F1.3: no images, or an empty list, answers as today, with a text body and only request", async () => {
    for (const images of [undefined, []]) {
      const { f, created, edits } = setup();
      const reply = await createRequest(f, { ...ok, ...(images ? { images } : {}) });
      expect(reply).toEqual({ status: 201, body: { number: 12, url: "https://github.com/acme/widget/issues/12" } });
      expect(created[0]!.body).toBe("## Request\n\nFollow the system theme.\n");
      expect(created[0]!.labels).toEqual([DEFAULT_LABELS.request]);
      expect(created[0]!.attached).toEqual([]);
      expect(edits).toEqual([]);
    }
  });

  it("F2.3: some uploads failed: 201 with the issue, the missing images' names and why it stays blocked; a comment names them", async () => {
    const { f, edits, comments } = setup({ failUploads: ["2.gif"] });
    const reply = await createRequest(f, { ...ok, images: [img("works.png", PNG), img("broken.gif", GIF)] });
    expect(reply).toEqual({
      status: 201,
      body: { number: 12, url: "https://github.com/acme/widget/issues/12", missingImages: ["broken.gif"], blocked: expect.stringContaining("remove the label to start the run") },
    });
    expect(edits).toEqual([]);
    expect(comments).toEqual([expect.stringContaining("`broken.gif`")]);
  });

  it("F1.5: removing blocked failed: 201, and the reply says to remove the label to start the run", async () => {
    const { f } = setup({ failEdit: true });
    const reply = await createRequest(f, { ...ok, images: [img("a.png", PNG)] });
    expect(reply).toEqual({
      status: 201,
      body: { number: 12, url: "https://github.com/acme/widget/issues/12", blocked: expect.stringMatching(new RegExp(`${DEFAULT_LABELS.blocked}.*remove the label to start the run`)) },
    });
  });

  it("F2.2: an SVG, a text file named .png, an image over 5 MB or a sixth image answers 400 naming it and the rule, and uploads and creates nothing", async () => {
    const { f, created } = setup();
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const cases: [unknown, string][] = [
      [[img("logo.svg", SVG)], "logo.svg: not a PNG, JPEG, GIF or WebP image"],
      [[img("a.png", PNG), img("notes.png", Buffer.from("just text"))], "notes.png: not a PNG, JPEG, GIF or WebP image"],
      [[img("huge.png", big)], "huge.png: over 5 MB"],
      [Array.from({ length: 6 }, (_, n) => img(`${n}.png`, PNG)), "images: at most 5 images"],
      [[img("a](https://example.com)`.png", SVG)], "a__https___example.com__.png: not a PNG, JPEG, GIF or WebP image"],
      ["nope", "images: must be a list of { name, data }"],
    ];
    for (const [images, error] of cases) expect(await createRequest(f, { ...ok, images })).toEqual({ status: 400, body: { error } });
    expect(created).toEqual([]);
  });
});
