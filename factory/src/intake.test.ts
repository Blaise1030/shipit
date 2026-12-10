import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import { submitRequest, type IntakeDeps } from "./intake.ts";

const LABELS = { ...DEFAULT_LABELS, request: "q:request", ready: "q:ready", blocked: "q:blocked" };
const cfg = { labels: LABELS, repos: [{ github: "acme/widget", path: "/src/widget" }] } as FactoryConfig;

/** A watched acme/widget unless `missing` names labels GitHub lacks; records every issue created. */
function deps(opts: { missing?: string[] } = {}) {
  const created: { repo: string; title: string; body: string; labels: string[] }[] = [];
  const github: Pick<GitHub, "createIssue" | "missingLabels"> = {
    async createIssue(repo, title, body, labels) {
      created.push({ repo, title, body, labels });
      return { number: 7, url: `https://github.com/${repo}/issues/7` };
    },
    missingLabels: async (_repo, names) => names.filter((n) => opts.missing?.includes(n)),
  };
  const d: IntakeDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
  };
  return { d, created };
}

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
      .toEqual({ ok: false, reason: "acme/widget isn't watching: needs /shipkit init" });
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
