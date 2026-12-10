import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub } from "./github.ts";
import { BUILD_MODELS } from "./models.ts";
import { createFactory } from "./poll.ts";
import { createRequest } from "./requests.ts";

const cfg = { labels: DEFAULT_LABELS, repos: [{ github: "acme/widget", path: "/src/widget" }, { github: "acme/gadget", path: "/src/gadget" }] } as FactoryConfig;

/** A factory whose acme/widget is watching and whose acme/gadget lacks its labels; records every issue created. */
function setup() {
  const created: { repo: string; title: string; body: string; labels: string[] }[] = [];
  const github = {
    async createIssue(repo: string, title: string, body: string, labels: string[]) {
      created.push({ repo, title, body, labels });
      return { number: 12, url: `https://github.com/${repo}/issues/12` };
    },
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
  return { f, created };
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
