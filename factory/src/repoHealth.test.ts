import { describe, expect, it } from "vitest";
import type { FactoryConfig, Labels, RepoConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, poll, startupReport, type PollDeps } from "./poll.ts";
import { checkRepo, checkRepos, createMissingLabels, createRepoLabels, describeState, type HealthDeps } from "./repoHealth.ts";
import type { RunResult } from "./runner.ts";

// Every role renamed, so a test can tell a configured name from a factory:* default.
const LABELS: Labels = {
  ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review",
  request: "q:request", spec: "q:spec", plan: "q:plan", tracking: "q:tracking", question: "q:question",
  answered: "q:answered", awaitingApproval: "q:awaiting", approved: "q:approved", changesRequested: "q:changes",
};
const REPO: RepoConfig = { github: "acme/widget", path: "/src/widget" };
const TIP = "abc123";

const AGENTS_LINK = "# widget\n\nRules: [SDLC](docs/conventions/ai-sdlc.md).\n";
const sdlcDoc = (ready: string, blocked: string) =>
  `# SDLC\n\n| Rule | Here |\n|---|---|\n| Labels | ready: \`${ready}\` · blocked: \`${blocked}\` · lanes: none |\n`;

/** Files as they are at the fetched tip, per clone. Anything else reads as missing. */
function healthDeps(files: Record<string, string>, opts: { missing?: string[] } = {}) {
  const reads: string[] = [];
  const labelChecks: string[][] = [];
  const deps: HealthDeps = {
    github: {
      async missingLabels(_repo, names) { labelChecks.push(names); return names.filter((n) => opts.missing?.includes(n)); },
    },
    fetchDefaultTip: async () => TIP,
    readAtCommit: async (_clone, commit, path) => {
      reads.push(`${commit}:${path}`);
      return commit === TIP ? files[path] ?? null : null;
    },
  };
  return { deps, reads, labelChecks };
}

const HEALTHY = { "AGENTS.md": AGENTS_LINK, "docs/conventions/ai-sdlc.md": sdlcDoc("q:ready", "q:blocked") };

describe("checkRepo", () => {
  it("is watching when the SDLC doc on the fetched tip names the configured labels and GitHub has them all", async () => {
    const { deps, reads, labelChecks } = healthDeps(HEALTHY);
    expect(await checkRepo(REPO, LABELS, deps)).toEqual({ kind: "watching" });
    // Everything is read at the commit the fetch returned, not the clone's checkout.
    expect(reads.every((r) => r.startsWith(`${TIP}:`))).toBe(true);
    // Every role, the intake ones too, so a repo without the request label isn't watching.
    expect(labelChecks).toEqual([[
      "q:ready", "q:blocked", "q:building", "q:review", "q:request", "q:spec", "q:plan", "q:tracking",
      "q:question", "q:answered", "q:awaiting", "q:approved", "q:changes",
    ]]);
  });

  it("needs /shipkit init when neither AGENTS.md nor CLAUDE.md exists on the fetched tip", async () => {
    const { deps } = healthDeps({});
    const state = await checkRepo(REPO, LABELS, deps);
    expect(state).toEqual({ kind: "needsInit" });
    expect(describeState(state)).toBe("needs /shipkit init");
  });

  it("needs /shipkit init when the agent instructions link no doc with a Labels rule", async () => {
    const { deps } = healthDeps({ "AGENTS.md": "# widget\n\nSee [README](README.md) and [site](https://example.com/x.md).\n", "README.md": "# hi\n" });
    expect(await checkRepo(REPO, LABELS, deps)).toEqual({ kind: "needsInit" });
  });

  it("needs /shipkit init when an SDLC doc sits at the default path but nothing links it", async () => {
    const { deps } = healthDeps({ "AGENTS.md": "# widget\n\nNo rules link here.\n", "docs/conventions/ai-sdlc.md": sdlcDoc("q:ready", "q:blocked") });
    expect(await checkRepo(REPO, LABELS, deps)).toEqual({ kind: "needsInit" });
  });

  it("finds the SDLC doc linked from CLAUDE.md, relative to the root, ignoring an anchor", async () => {
    const { deps } = healthDeps({ "CLAUDE.md": "Rules: [x](./docs/rules.md#labels)\n", "docs/rules.md": sdlcDoc("q:ready", "q:blocked") });
    expect(await checkRepo(REPO, LABELS, deps)).toEqual({ kind: "watching" });
  });

  it("never reads a link that leaves the repo or is absolute", async () => {
    const { deps, reads } = healthDeps({ "AGENTS.md": "[a](../other/ai-sdlc.md) [b](/etc/ai-sdlc.md)\n" });
    expect(await checkRepo(REPO, LABELS, deps)).toEqual({ kind: "needsInit" });
    expect(reads).toEqual([`${TIP}:AGENTS.md`, `${TIP}:CLAUDE.md`]);
  });

  it("is a label mismatch, with both names, when the doc's ready or blocked label differs from shipit.yml", async () => {
    const { deps } = healthDeps({ "AGENTS.md": AGENTS_LINK, "docs/conventions/ai-sdlc.md": sdlcDoc("factory:ready", "q:blocked") });
    const state = await checkRepo(REPO, LABELS, deps);
    expect(describeState(state)).toBe("label mismatch: ready is factory:ready in docs/conventions/ai-sdlc.md but q:ready in shipit.yml");

    const both = healthDeps({ "AGENTS.md": AGENTS_LINK, "docs/conventions/ai-sdlc.md": sdlcDoc("r", "b") });
    expect(describeState(await checkRepo(REPO, LABELS, both.deps))).toBe(
      "label mismatch: ready is r in docs/conventions/ai-sdlc.md but q:ready in shipit.yml; blocked is b in docs/conventions/ai-sdlc.md but q:blocked in shipit.yml",
    );
  });

  it("is a label mismatch when the doc's Labels rule leaves blocked unset", async () => {
    const doc = "| Rule | Here |\n|---|---|\n| Labels | ready: `q:ready` · lanes: none |\n";
    const { deps } = healthDeps({ "AGENTS.md": AGENTS_LINK, "docs/conventions/ai-sdlc.md": doc });
    expect(describeState(await checkRepo(REPO, LABELS, deps))).toBe(
      "label mismatch: blocked is not set in docs/conventions/ai-sdlc.md but q:blocked in shipit.yml",
    );
  });

  it("is missing labels, naming each, when GitHub lacks any configured label", async () => {
    const { deps } = healthDeps(HEALTHY, { missing: ["q:building", "q:review"] });
    const state = await checkRepo(REPO, LABELS, deps);
    expect(state).toEqual({ kind: "missingLabels", names: ["q:building", "q:review"] });
    expect(describeState(state)).toBe("missing labels: q:building, q:review");
  });

  it("is can't check, with the reason, when the fetch fails", async () => {
    const { deps } = healthDeps(HEALTHY);
    deps.fetchDefaultTip = async () => { throw new Error("no origin"); };
    expect(describeState(await checkRepo(REPO, LABELS, deps))).toBe("can't check: no origin");
  });
});

describe("start report", () => {
  it("prints each repo's state instead of watching when it isn't healthy", () => {
    const config = { labels: LABELS, concurrency: 2, pollIntervalSeconds: 60, repos: [REPO, { github: "acme/gadget", path: "/g" }] } as FactoryConfig;
    const report = startupReport(config, new Map([["acme/widget", "watching"], ["acme/gadget", "needs /shipkit init"]]));
    expect(report).toMatch(/^acme\/widget\s+watching$/m);
    expect(report).toMatch(/^acme\/gadget\s+needs \/shipkit init$/m);
  });
});

// Two repos in memory: widget is healthy, gadget's state comes from the test.
function factoryWith(gadget: { files?: Record<string, string>; missing?: readonly string[] }) {
  const issues = [
    { repo: "acme/widget", number: 1, title: "w", body: "", createdAt: "", labels: [LABELS.ready] },
    { repo: "acme/gadget", number: 2, title: "g", body: "", createdAt: "", labels: [LABELS.ready] },
  ];
  const seen: string[] = [];
  const github: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(repo, label) { seen.push(label); return issues.filter((i) => i.repo === repo && i.labels.includes(label)) as Issue[]; },
    async setLabels(repo, n, add, remove) {
      seen.push(...add, ...remove);
      const issue = issues.find((i) => i.repo === repo && i.number === n)!;
      issue.labels = [...issue.labels.filter((l) => !remove.includes(l)), ...add];
    },
    async missingLabels(repo, names) { return repo === "acme/gadget" ? names.filter((n) => gadget.missing?.includes(n)) : []; },
    async createLabels(_repo, names) { seen.push(...names); },
    createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
    async comment() {},
    // No linked PRs, so cleanup leaves every issue alone.
    linkedPr: async () => null,
    hasCommentWithMarker: async () => false,
    labelActor: async () => "owner",
    viewer: async () => "owner", comments: async () => [],
    permission: async () => "admin",
  };
  const files: Record<string, Record<string, string>> = { "/src/widget": HEALTHY, "/src/gadget": gadget.files ?? HEALTHY };
  let finishRun: (r: RunResult) => void = () => {};
  const logs: string[] = [];
  const deps: PollDeps = {
    github,
    fetchDefaultTip: async () => TIP,
    readAtCommit: async (clone, _commit, path) => files[clone]?.[path] ?? null,
    ensureWorktree: async () => "created",
    startRun: () => ({ result: new Promise<RunResult>((resolve) => { finishRun = resolve; }), logFile: "/l", stop() {} }),
    log: (line) => logs.push(line),
    warn: (line) => logs.push(`warn: ${line}`),
  };
  const config = {
    pollIntervalSeconds: 60, concurrency: 5, runTimeoutMinutes: 90, worktreeRoot: "/wt", logDir: "/l", models: {}, labels: LABELS, allowedTools: [], ui: { port: 0 },
    repos: [REPO, { github: "acme/gadget", path: "/src/gadget" }],
  } satisfies FactoryConfig;
  return { factory: createFactory(config, deps), issues, seen, logs, files, finish: (r: RunResult) => finishRun(r) };
}

describe("poll with repo health", () => {
  for (const [name, gadget] of [
    ["needs /shipkit init", { files: {} }],
    ["label mismatch", { files: { "AGENTS.md": AGENTS_LINK, "docs/conventions/ai-sdlc.md": sdlcDoc("factory:ready", "q:blocked") } }],
    ["missing labels", { missing: ["q:review"] }],
  ] as const) {
    it(`claims none of a repo's issues while it is ${name}, and still claims the healthy repo's`, async () => {
      const t = factoryWith(gadget);
      await poll(t.factory);
      expect(t.issues.map((i) => [i.repo, i.labels])).toEqual([
        ["acme/widget", [LABELS.building]],
        ["acme/gadget", [LABELS.ready]],
      ]);
    });
  }

  it("checks again each poll, logging a repo's state when it changes", async () => {
    const t = factoryWith({ files: {} });
    await checkRepos(t.factory);
    await poll(t.factory);
    expect(t.logs.filter((l) => l.startsWith("acme/gadget  "))).toEqual([]);
    t.files["/src/gadget"] = HEALTHY;
    await poll(t.factory);
    expect(t.logs).toContain("acme/gadget  watching");
    expect(t.issues[1]!.labels).toEqual([LABELS.building]);
  });

  it("resumes no issue left building in a repo that isn't watching, and resumes it once the repo is", async () => {
    const t = factoryWith({ files: {} });
    t.issues[1]!.labels = [LABELS.building];
    await poll(t.factory);
    expect(t.logs.filter((l) => l.includes("resuming"))).toEqual([]);
    t.files["/src/gadget"] = HEALTHY;
    await poll(t.factory);
    expect(t.logs.filter((l) => l.includes("resuming"))).toEqual(["acme/gadget#2 resuming: building with no run"]);
  });

  it("reads and writes only the configured label names, never a factory:* default", async () => {
    // gadget becomes healthy after the first poll, so one run ends DONE and the other fails.
    const t = factoryWith({ files: {} });
    await poll(t.factory);
    t.finish({ kind: "done", prUrl: "https://github.com/acme/widget/pull/3" });
    t.files["/src/gadget"] = HEALTHY;
    await poll(t.factory);
    expect(t.issues[0]!.labels).toEqual([LABELS.inReview]);
    t.finish({ kind: "failed", exitCode: 1, tail: [] });
    await poll(t.factory);
    expect(t.issues[1]!.labels).toEqual([LABELS.blocked]);
    expect(t.seen.filter((l) => l.startsWith("factory:"))).toEqual([]);
    // A poll lists the five stage labels, answered questions and issues awaiting approval, claims, and relabels.
    expect(new Set(t.seen)).toEqual(new Set([
      LABELS.ready, LABELS.request, LABELS.spec, LABELS.plan, LABELS.tracking, LABELS.building, LABELS.blocked, LABELS.inReview, LABELS.answered, LABELS.awaitingApproval,
    ]));
  });
});

describe("createMissingLabels", () => {
  it("creates each repo's missing labels and prints each one created", async () => {
    const created: string[] = [];
    const github = {
      async missingLabels(repo: string, names: string[]) { return repo === "acme/gadget" ? names.filter((n) => n !== LABELS.ready) : []; },
      async createLabels(repo: string, names: string[]) { created.push(...names.map((n) => `${repo} ${n}`)); },
    };
    const lines: string[] = [];
    const config = { labels: LABELS, repos: [REPO, { github: "acme/gadget", path: "/g" }] } as FactoryConfig;
    expect(await createMissingLabels(config, github, (l) => lines.push(l), (l) => lines.push(`warn: ${l}`))).toBe(true);
    // Every role but the one gadget has, the intake ones too.
    const made = Object.values(LABELS).filter((n) => n !== LABELS.ready);
    expect(made).toContain("q:request");
    expect(created).toEqual(made.map((n) => `acme/gadget ${n}`));
    expect(lines).toEqual(["acme/widget  all labels present", ...made.map((n) => `acme/gadget  created ${n}`)]);
  });

  it("still does every other repo when one repo fails, and reports the failure", async () => {
    const created: string[] = [];
    const github = {
      async missingLabels(repo: string) {
        if (repo === "acme/widget") throw new Error("HTTP 403: no admin rights");
        return [LABELS.inReview];
      },
      async createLabels(repo: string, names: string[]) { created.push(...names.map((n) => `${repo} ${n}`)); },
    };
    const lines: string[] = [];
    const config = { labels: LABELS, repos: [REPO, { github: "acme/gadget", path: "/g" }] } as FactoryConfig;
    expect(await createMissingLabels(config, github, (l) => lines.push(l), (l) => lines.push(`warn: ${l}`))).toBe(false);
    expect(created).toEqual(["acme/gadget q:review"]);
    expect(lines).toEqual(["warn: acme/widget  can't create labels: HTTP 403: no admin rights", "acme/gadget  created q:review"]);
  });
});

describe("createRepoLabels (F2.6: the one-repo form)", () => {
  it("creates only the missing labels of the repo it is given and returns each name created", async () => {
    const created: string[] = [];
    const github = {
      async missingLabels(repo: string, names: string[]) { return repo === "acme/gadget" ? names.filter((n) => n !== LABELS.ready) : names; },
      async createLabels(repo: string, names: string[]) { created.push(...names.map((n) => `${repo} ${n}`)); },
    };
    const made = await createRepoLabels("acme/gadget", LABELS, github);
    const expected = Object.values(LABELS).filter((n) => n !== LABELS.ready);
    expect(made).toEqual(expected);
    expect(created).toEqual(expected.map((n) => `acme/gadget ${n}`));
  });
});
