import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, RepoCatalog } from "./github.ts";
import { createFactory, type Factory } from "./poll.ts";
import { checkRepo, keepState } from "./repoHealth.ts";
import { addRepo, cloneOrigin, createLabelsFor, findClones, listGithubRepos, parseOrigin, removeRepo, watchedRepos } from "./repos.ts";
import { noteLabelled } from "./settings.ts";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "repos-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A git repo in a new folder of `<dir>` (named for `name`) with `origin` set to `url` (no origin when null). */
let cloneCount = 0;
function clone(name: string, url: string | null): string {
  const path = join(dir, `${name}-${++cloneCount}`);
  mkdirSync(path);
  execFileSync("git", ["init", "-q", path]);
  if (url !== null) execFileSync("git", ["-C", path, "remote", "add", "origin", url]);
  return path;
}

describe("F2.3: the origin of a clone", () => {
  it.each([
    ["https://github.com/Acme/Widget.git", "acme/widget"],
    ["https://github.com/acme/widget", "acme/widget"],
    ["git@github.com:acme/widget.git", "acme/widget"],
    ["git@github.com:ACME/Widget", "acme/widget"],
    ["ssh://git@github.com/acme/widget.git", "acme/widget"],
    ["https://github.com/acme/widget.git/", "acme/widget"],
    ["https://github.com/a.b/c_d-e.git", "a.b/c_d-e"],
  ])("%s is %s", (url, repo) => {
    expect(parseOrigin(url)).toBe(repo);
  });

  it.each(["", "/some/local/path.git", "https://example.com/acme/widget.git", "https://github.com/acme", "https://github.com/acme/widget/extra", "git@github.com:acme/wid get.git"])(
    "%j names no GitHub repo",
    (url) => expect(parseOrigin(url)).toBeNull(),
  );

  it("reads the raw origin setting of the folder, not a rewrite of it", async () => {
    const path = clone("a", "https://github.com/acme/widget.git");
    execFileSync("git", ["-C", path, "config", "url.https://mirror.test/.insteadOf", "https://github.com/"]);
    expect(await cloneOrigin(path)).toBe("acme/widget");
  });

  it("is null for a folder with no origin, one that isn't a git repo, and one that doesn't exist", async () => {
    expect(await cloneOrigin(clone("b", null))).toBeNull();
    mkdirSync(join(dir, "plain"));
    expect(await cloneOrigin(join(dir, "plain"))).toBeNull();
    expect(await cloneOrigin(join(dir, "missing"))).toBeNull();
  });
});

/** A GitHub whose list calls answer from `owners` (login first, then organisations) and `lists`. */
function listingGitHub(owners: string[], lists: Record<string, { github: string; pushedAt: string; archived?: boolean }[]>): Pick<RepoCatalog, "listOwners" | "listRepos"> {
  return {
    listOwners: async () => owners,
    listRepos: async (owner) => (lists[owner] ?? []).map((r) => ({ archived: false, ...r })),
  };
}

describe("F1.2, F1.4: your repositories", () => {
  it("lists each owner's unwatched, unarchived repos, most recently pushed first", async () => {
    const github = listingGitHub(["me", "org"], {
      me: [{ github: "me/old", pushedAt: "2026-01-01T00:00:00Z" }, { github: "me/watched", pushedAt: "2026-12-09T00:00:00Z" }, { github: "me/gone", pushedAt: "2026-12-08T00:00:00Z", archived: true }],
      org: [{ github: "org/new", pushedAt: "2026-12-05T00:00:00Z" }],
    });
    const out = await listGithubRepos(github, ["ME/Watched"]);
    expect(out.repos).toEqual([
      { github: "org/new", pushedAt: "2026-12-05T00:00:00Z" },
      { github: "me/old", pushedAt: "2026-01-01T00:00:00Z" },
    ]);
    expect(out.truncated).toBe(false);
  });

  it("says so when an owner's list was cut at 1,000", async () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ github: `me/r${i}`, pushedAt: "2026-01-01T00:00:00Z" }));
    expect((await listGithubRepos(listingGitHub(["me"], { me: many }), [])).truncated).toBe(true);
    expect((await listGithubRepos(listingGitHub(["me"], { me: many.slice(1) }), [])).truncated).toBe(false);
  });

  it("fails with gh's own message when a list call fails", async () => {
    const github: Pick<RepoCatalog, "listOwners" | "listRepos"> = { listOwners: async () => ["me"], listRepos: async () => { throw new Error("HTTP 502: bad gateway"); } };
    await expect(listGithubRepos(github, [])).rejects.toThrow("HTTP 502: bad gateway");
  });
});

const YAML = (path: string) => `# Queue
concurrency: 2   # keep it low
pollIntervalSeconds: 600
repos:
  - github: zeta/last   # kept
    path: ${path}
  - github: acme/first
    path: ~/src/first
`;

/** A factory reading `<dir>/shipit.yml`, with a GitHub that finds `exists` repos and a health check that says needs /shipkit init. */
function setup(exists: string[] = ["acme/gadget"], failView = false) {
  const file = join(dir, "shipit.yml");
  writeFileSync(file, YAML(join(dir, "zeta")));
  const viewed: string[] = [];
  const catalog: RepoCatalog = {
    listOwners: async () => [],
    listRepos: async () => [],
    repoExists: async (repo: string) => {
      viewed.push(repo);
      if (failView) throw new Error("HTTP 502: gh is down");
      return exists.includes(repo);
    },
  };
  const github = { missingLabels: async () => [] } as unknown as GitHub;
  const config: FactoryConfig = {
    pollIntervalSeconds: 600, concurrency: 2, runTimeoutMinutes: 90, worktreeRoot: "/wt", logDir: "/logs", models: {}, labels: DEFAULT_LABELS, allowedTools: ["Read"], ui: { port: 0 },
    repos: [{ github: "zeta/last", path: join(dir, "zeta") }],
  };
  const f: Factory = createFactory(config, {
    github, catalog, startRun: () => { throw new Error("no runs"); }, fetchDefaultTip: async () => "abc", readAtCommit: async () => null,
    ensureWorktree: async () => "created", log: () => {}, warn: () => {},
  });
  f.configPath = file;
  return { f, file, viewed };
}

describe("F1.1: the watched repos", () => {
  it("lists each repo in shipit.yml sorted by owner/name, with waiting for the next poll as the state before any check", () => {
    const { f } = setup();
    expect(watchedRepos(f)).toEqual([
      { github: "acme/first", path: "~/src/first", state: null, live: false },
      { github: "zeta/last", path: join(dir, "zeta"), state: null, live: true },
    ]);
  });
});

describe("F1.5: live", () => {
  it("is true only for a repo the running config has loaded, whatever its case, and runs no gh", () => {
    const { f, file, viewed } = setup();
    f.config = { ...f.config, repos: [{ github: "Acme/First", path: "~/src/first" }] };
    expect(watchedRepos(f).map((r) => [r.github, r.live])).toEqual([["acme/first", true], ["zeta/last", false]]);
    // A repo the poll hasn't loaded yet (just added to the file) is not live.
    f.config = { ...f.config, repos: [] };
    expect(watchedRepos(f).every((r) => !r.live)).toBe(true);
    expect(viewed).toEqual([]);
    expect(file).toBeTruthy();
  });
});

describe("F2.4: what POST /api/repos checks", () => {
  const gadget = () => clone("gadget", "git@github.com:Acme/Gadget.git");

  it("refuses a malformed github with 400 naming it, and asks gh nothing", async () => {
    const { f, file, viewed } = setup();
    const before = readFileSync(file, "utf8");
    for (const github of ["--help", "-x/y", "acme", "a/b/c", "a b/c", "", 7, null, undefined]) {
      expect(await addRepo(f, { github, path: gadget() })).toMatchObject({ status: 400, body: { field: "github" } });
    }
    expect(viewed).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("refuses a repo gh can't find with 400 on github", async () => {
    const { f, file } = setup();
    const before = readFileSync(file, "utf8");
    expect(await addRepo(f, { github: "acme/nope", path: gadget() })).toMatchObject({ status: 400, body: { field: "github" } });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("answers 502 with gh's message when gh itself fails", async () => {
    const { f, file } = setup(["acme/gadget"], true);
    const before = readFileSync(file, "utf8");
    expect(await addRepo(f, { github: "acme/gadget", path: gadget() })).toEqual({ status: 502, body: { error: "HTTP 502: gh is down" } });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("refuses a repo that is already watched, whatever its case", async () => {
    const { f } = setup(["acme/gadget", "zeta/last"]);
    expect(await addRepo(f, { github: "Zeta/Last", path: gadget() })).toMatchObject({ status: 400, body: { field: "github" } });
  });

  it("refuses a folder that is not absolute, missing, not a folder, or not a string, naming path", async () => {
    const { f, file } = setup();
    const before = readFileSync(file, "utf8");
    writeFileSync(join(dir, "afile"), "");
    for (const path of ["relative/gadget", "~/gadget", join(dir, "missing"), join(dir, "afile"), "", 7, null, undefined]) {
      expect(await addRepo(f, { github: "acme/gadget", path }), String(path)).toMatchObject({ status: 400, body: { field: "path" } });
    }
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("refuses a folder that exists but can't be read, naming path", async () => {
    if (process.getuid?.() === 0) return; // root reads anything
    const { f, file } = setup();
    const before = readFileSync(file, "utf8");
    const path = clone("locked", "https://github.com/acme/gadget.git");
    chmodSync(path, 0o000);
    try {
      expect(await addRepo(f, { github: "acme/gadget", path })).toMatchObject({ status: 400, body: { field: "path", error: expect.stringContaining("read") } });
    } finally {
      chmodSync(path, 0o755);
    }
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("checks the folder itself before its origin: a missing folder is named as missing, not as the wrong origin", async () => {
    const { f } = setup();
    const reply = await addRepo(f, { github: "acme/gadget", path: join(dir, "missing") });
    expect(reply).toMatchObject({ status: 400, body: { field: "path", error: expect.stringContaining("existing folder") } });
    const other = await addRepo(f, { github: "acme/gadget", path: clone("other", "https://github.com/acme/other.git") });
    expect(other).toMatchObject({ status: 400, body: { field: "path", error: expect.stringContaining("origin is acme/other") } });
  });

  it("refuses a subfolder of a clone, even with the right origin, naming path; the clone's own folder, also through a symlink, is accepted", async () => {
    const { f, file } = setup();
    const root = clone("gadget", "https://github.com/acme/gadget.git");
    const sub = join(root, "docs");
    mkdirSync(sub);
    const before = readFileSync(file, "utf8");
    expect(await addRepo(f, { github: "acme/gadget", path: sub })).toMatchObject({ status: 400, body: { field: "path", error: expect.stringContaining("top level") } });
    expect(readFileSync(file, "utf8")).toBe(before);
    const link = join(dir, "link-to-gadget");
    symlinkSync(root, link);
    expect(await addRepo(f, { github: "acme/gadget", path: link })).toMatchObject({ status: 201 });
  });

  it("two adds of the same repo that overlap: one is added, the other is refused as already watched", async () => {
    const { f, file } = setup();
    const slow = f.catalog!.repoExists;
    f.catalog!.repoExists = async (repo) => { await new Promise((r) => setTimeout(r, 10)); return slow(repo); };
    const replies = await Promise.all([
      addRepo(f, { github: "acme/gadget", path: clone("gadget", "https://github.com/acme/gadget.git") }),
      addRepo(f, { github: "acme/gadget", path: clone("gadget", "https://github.com/acme/gadget.git") }),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(replies.find((r) => r.status === 400)).toMatchObject({ body: { field: "github" } });
    expect(readFileSync(file, "utf8").match(/github: acme\/gadget/g)).toHaveLength(1);
  });

  it("refuses a folder whose origin is another repo, or none, naming path", async () => {
    const { f, file } = setup();
    const before = readFileSync(file, "utf8");
    expect(await addRepo(f, { github: "acme/gadget", path: clone("other", "https://github.com/acme/other.git") })).toMatchObject({ status: 400, body: { field: "path" } });
    expect(await addRepo(f, { github: "acme/gadget", path: clone("bare", null) })).toMatchObject({ status: 400, body: { field: "path" } });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("checks in order: the shape, then gh, then already watched, then the folder", async () => {
    const { f } = setup(["zeta/last"]);
    // Not found on gh beats a bad folder; already watched beats a bad folder.
    expect(await addRepo(f, { github: "acme/nope", path: "relative" })).toMatchObject({ body: { field: "github" } });
    expect(await addRepo(f, { github: "zeta/last", path: "relative" })).toMatchObject({ body: { field: "github" } });
    expect(await addRepo(f, { github: "zeta/last", path: join(dir, "missing") })).toMatchObject({ body: { field: "github" } });
  });
});

describe("F2.5, F2.5a, F2.5b: a passing add", () => {
  it("writes the repo into shipit.yml with its comments kept and answers 201", async () => {
    const { f, file } = setup();
    const path = clone("gadget", "https://github.com/acme/gadget.git");
    const reply = await addRepo(f, { github: "acme/gadget", path });
    expect(reply.status).toBe(201);
    const text = readFileSync(file, "utf8");
    for (const kept of ["# Queue", "# keep it low", "# kept"]) expect(text).toContain(kept);
    expect(text).toContain("github: acme/gadget");
    expect(text).toContain(`path: ${path}`);
    expect(watchedRepos(f).map((r) => r.github)).toEqual(["acme/first", "acme/gadget", "zeta/last"]);
  });

  it("runs the health check at once and keeps its state for the repo's row", async () => {
    const { f } = setup();
    const reply = await addRepo(f, { github: "acme/gadget", path: clone("gadget", "https://github.com/acme/gadget.git") });
    // readAtCommit finds no agent instructions: the state is `needs /shipkit init`.
    expect(reply.body).toMatchObject({ github: "acme/gadget", state: "needs /shipkit init" });
    expect(watchedRepos(f).find((r) => r.github === "acme/gadget")?.state).toBe("needs /shipkit init");
    expect(watchedRepos(f).find((r) => r.github === "zeta/last")?.state).toBeNull();
  });

  it("keeps a failed health check as the repo's state: the add still answers 201", async () => {
    const { f } = setup();
    f.fetchDefaultTip = async () => { throw new Error("can't reach origin"); };
    const reply = await addRepo(f, { github: "acme/gadget", path: clone("gadget", "https://github.com/acme/gadget.git") });
    expect(reply).toMatchObject({ status: 201, body: { state: "can't check: can't reach origin" } });
    expect(watchedRepos(f).find((r) => r.github === "acme/gadget")?.state).toBe("can't check: can't reach origin");
  });

  it("reads and writes shipit.yml with no wait between them: two adds that overlap both end up in the file", async () => {
    const { f, file } = setup(["acme/gadget", "acme/gizmo"]);
    const slow = f.catalog!.repoExists;
    f.catalog!.repoExists = async (repo) => { await new Promise((r) => setTimeout(r, repo === "acme/gadget" ? 40 : 5)); return slow(repo); };
    const replies = await Promise.all([
      addRepo(f, { github: "acme/gadget", path: clone("gadget", "https://github.com/acme/gadget.git") }),
      addRepo(f, { github: "acme/gizmo", path: clone("gizmo", "https://github.com/acme/gizmo.git") }),
    ]);
    expect(replies.map((r) => r.status)).toEqual([201, 201]);
    expect(watchedRepos(f).map((r) => r.github)).toEqual(["acme/first", "acme/gadget", "acme/gizmo", "zeta/last"]);
    expect(readFileSync(file, "utf8")).toContain("# kept");
  });

  it("does not touch the running config: the repo is live from the next poll", async () => {
    const { f } = setup();
    await addRepo(f, { github: "acme/gadget", path: clone("gadget", "https://github.com/acme/gadget.git") });
    expect(f.config.repos.map((r) => r.github)).toEqual(["zeta/last"]);
  });

  it("answers 404 when the factory has no shipit.yml", async () => {
    const { f } = setup();
    delete f.configPath;
    expect(await addRepo(f, { github: "acme/gadget", path: clone("gadget", "https://github.com/acme/gadget.git") })).toMatchObject({ status: 404 });
  });
});

describe("F2.2: finding the clone of a repo", () => {
  /** A home folder with `Developer/<names>` and the watched repo's parent `<dir>/work` (zeta's path is `<dir>/work/zeta`). */
  function layout(developer: string[], work: string[] = []) {
    const home = join(dir, "home");
    mkdirSync(home);
    for (const n of developer) mkdirSync(join(home, "Developer", n), { recursive: true });
    for (const n of work) mkdirSync(join(dir, "work", n), { recursive: true });
    mkdirSync(join(dir, "work", "zeta"), { recursive: true });
    const file = join(dir, "shipit.yml");
    writeFileSync(file, YAML(join(dir, "work", "zeta")));
    return { home, file };
  }

  it("looks only one level inside the watched repos' parent folders and ~/Developer", async () => {
    const { home, file } = layout(["near"], ["sibling"]);
    mkdirSync(join(home, "Developer", "near", "deeper"));
    mkdirSync(join(home, "Elsewhere", "far"), { recursive: true });
    mkdirSync(join(dir, "other", "far"), { recursive: true });
    const seen: string[] = [];
    await findClones({ configPath: file }, "acme/gadget", async (folder) => { seen.push(folder); return null; }, home);
    expect(seen.sort()).toEqual([join(home, "Developer", "near"), join(dir, "work", "sibling"), join(dir, "work", "zeta")].sort());
  });

  it("looks at no more than 100 folders", async () => {
    const { home, file } = layout(Array.from({ length: 80 }, (_, i) => `a${i}`), Array.from({ length: 80 }, (_, i) => `b${i}`));
    let seen = 0;
    await findClones({ configPath: file }, "acme/gadget", async () => { seen++; return null; }, home);
    expect(seen).toBe(100);
  });

  it("runs at most 8 git calls at a time, and does use all 8", async () => {
    const { home, file } = layout(Array.from({ length: 40 }, (_, i) => `a${i}`));
    let live = 0;
    let peak = 0;
    await findClones({ configPath: file }, "acme/gadget", async () => {
      peak = Math.max(peak, ++live);
      await new Promise((r) => setTimeout(r, 5));
      live--;
      return null;
    }, home);
    expect(peak).toBe(8);
  });

  it("returns only the folders of that repo, at most 3, and no other folder", async () => {
    const { home, file } = layout(["g1", "g2", "g3", "g4", "other"]);
    const found = await findClones({ configPath: file }, "Acme/Gadget", async (folder) => (/g\d$/.test(folder) ? "acme/gadget" : "acme/other"), home);
    expect(found).toHaveLength(3);
    for (const folder of found) expect(folder).toMatch(/Developer\/g\d$/);
  });

  it("finds a real clone by its origin in a watched repo's parent, and skips a clone of another repo", async () => {
    const { home, file } = layout([]);
    const real = join(dir, "work", "gadget");
    execFileSync("git", ["init", "-q", real]);
    execFileSync("git", ["-C", real, "remote", "add", "origin", "https://github.com/acme/gadget.git"]);
    const other = join(dir, "work", "other");
    execFileSync("git", ["init", "-q", other]);
    execFileSync("git", ["-C", other, "remote", "add", "origin", "https://github.com/acme/other.git"]);
    expect(await findClones({ configPath: file }, "acme/gadget", undefined, home)).toEqual([real]);
  });

  it("looks at a folder once when search folders overlap: a watched repo inside ~/Developer, or two watched repos sharing a parent", async () => {
    const home = join(dir, "home");
    mkdirSync(join(home, "Developer", "a"), { recursive: true });
    mkdirSync(join(home, "Developer", "b"));
    const file = join(dir, "shipit.yml");
    writeFileSync(file, `repos:\n  - github: zeta/last\n    path: ${join(home, "Developer", "a")}\n  - github: acme/first\n    path: ${join(home, "Developer", "b")}\n`);
    const seen: string[] = [];
    const found = await findClones({ configPath: file }, "acme/gadget", async (folder) => { seen.push(folder); return folder.endsWith("/b") ? "acme/gadget" : null; }, home);
    expect(seen.sort()).toEqual([join(home, "Developer", "a"), join(home, "Developer", "b")]);
    expect(found).toEqual([join(home, "Developer", "b")]);
  });

  it("shares the 100-folder budget between the search places, so a big ~/Developer does not hide a watched repo's parent", async () => {
    const { home, file } = layout(Array.from({ length: 120 }, (_, i) => `d${String(i).padStart(3, "0")}`), ["zz-clone"]);
    const seen: string[] = [];
    const found = await findClones({ configPath: file }, "acme/gadget", async (folder) => { seen.push(folder); return folder.endsWith("zz-clone") ? "acme/gadget" : null; }, home);
    expect(found).toEqual([join(dir, "work", "zz-clone")]);
    expect(seen.length).toBeLessThanOrEqual(100);
  });

  it("does not search your home folder or the filesystem root because a watched repo sits directly in one", async () => {
    const home = join(dir, "home");
    mkdirSync(join(home, "Documents"), { recursive: true });
    const file = join(dir, "shipit.yml");
    writeFileSync(file, `repos:\n  - github: zeta/last\n    path: ${join(home, "last")}\n  - github: acme/first\n    path: /first\n`);
    const seen: string[] = [];
    await findClones({ configPath: file }, "acme/gadget", async (folder) => { seen.push(folder); return null; }, home);
    expect(seen).toEqual([]);
  });

  it("looks inside a folder that is a symlink to a clone", async () => {
    const { home, file } = layout([]);
    const real = join(dir, "elsewhere", "gadget");
    mkdirSync(real, { recursive: true });
    execFileSync("git", ["init", "-q", real]);
    execFileSync("git", ["-C", real, "remote", "add", "origin", "https://github.com/acme/gadget.git"]);
    symlinkSync(real, join(dir, "work", "gadget-link"));
    expect(await findClones({ configPath: file }, "acme/gadget", undefined, home)).toEqual([join(dir, "work", "gadget-link")]);
  });

  it("finds nothing when the factory has no shipit.yml and ~/Developer is missing", async () => {
    expect(await findClones({}, "acme/gadget", undefined, join(dir, "nohome"))).toEqual([]);
  });
});

describe("F2.6: Create labels for one repo", () => {
  const ALL = Object.values(DEFAULT_LABELS);
  const AGENTS = "See [the rules](docs/ai-sdlc.md).";
  const DOC = `| Labels | ready: \`${DEFAULT_LABELS.ready}\` · blocked: \`${DEFAULT_LABELS.blocked}\` |`;

  /** A factory whose fake GitHub has per-repo labels (`have`), records every label created, and whose clones have run /shipkit init. */
  function labelled(have: Record<string, string[]>) {
    const { f } = setup();
    const made: string[] = [];
    f.github = {
      missingLabels: async (repo: string, names: string[]) => names.filter((n) => !(have[repo] ?? ALL).includes(n)),
      createLabels: async (repo: string, names: string[]) => {
        for (const n of names) { (have[repo] ??= [...ALL]).push(n); made.push(`${repo} ${n}`); }
      },
    } as unknown as GitHub;
    f.readAtCommit = async (_clone, _tip, path) => (path === "AGENTS.md" ? AGENTS : path === "docs/ai-sdlc.md" ? DOC : null);
    return { f, made, have };
  }

  it("creates only that repo's missing labels, lists each name, and checks the repo again so its row shows the new state", async () => {
    const missing = [DEFAULT_LABELS.inReview, DEFAULT_LABELS.question];
    const { f, made } = labelled({
      "acme/first": ALL.filter((n) => !missing.includes(n)),
      "zeta/last": ALL.filter((n) => n !== DEFAULT_LABELS.spec),
    });
    // The row first says what is missing.
    keepState(f, "acme/first", await checkRepo({ github: "acme/first", path: "/x" }, DEFAULT_LABELS, f));
    expect(watchedRepos(f).find((r) => r.github === "acme/first")?.state).toBe(`missing labels: ${missing.join(", ")}`);

    const reply = await createLabelsFor(f, { github: "acme/first" });
    expect(reply).toEqual({ status: 200, body: { github: "acme/first", created: missing, state: "watching" } });
    expect(made).toEqual(missing.map((n) => `acme/first ${n}`)); // nothing in zeta/last, which also lacks one
    expect(watchedRepos(f).find((r) => r.github === "acme/first")?.state).toBe("watching");
    expect(watchedRepos(f).find((r) => r.github === "zeta/last")?.state).toBeNull();
  });

  it("shows what the second check finds, not what creating implies: a label still missing after creating stays in the row's state", async () => {
    const { f } = labelled({ "acme/first": ALL.filter((n) => n !== DEFAULT_LABELS.spec) });
    const base = f.github.missingLabels;
    let checks = 0;
    // The second check still finds one label missing (say GitHub hasn't listed it yet).
    f.github.missingLabels = async (repo, names) => (++checks <= 2 ? base(repo, names) : [DEFAULT_LABELS.plan]);
    const reply = await createLabelsFor(f, { github: "acme/first" });
    expect(checks).toBe(3); // the check before, the one create reads, the check after
    expect(reply.body).toMatchObject({ created: [DEFAULT_LABELS.spec], state: `missing labels: ${DEFAULT_LABELS.plan}` });
    expect(watchedRepos(f).find((r) => r.github === "acme/first")?.state).toBe(`missing labels: ${DEFAULT_LABELS.plan}`);
  });

  it("refuses a repo that isn't watched or isn't owner/name, and creates nothing", async () => {
    const { f, made } = labelled({ "acme/other": [] });
    expect(await createLabelsFor(f, { github: "acme/other" })).toMatchObject({ status: 400, body: { field: "github" } });
    expect(await createLabelsFor(f, { github: "--help" })).toMatchObject({ status: 400, body: { field: "github" } });
    expect(await createLabelsFor(f, {})).toMatchObject({ status: 400, body: { field: "github" } });
    expect(made).toEqual([]);
  });

  it("answers 409 for a repo with no missing labels, and creates nothing", async () => {
    const { f, made } = labelled({});
    expect(await createLabelsFor(f, { github: "acme/first" })).toMatchObject({ status: 409, body: { state: "watching" } });
    expect(made).toEqual([]);
  });

  it("answers 502 with gh's message when creating fails", async () => {
    const { f } = labelled({ "acme/first": [] });
    f.github.createLabels = async () => { throw new Error("HTTP 403: no admin rights"); };
    expect(await createLabelsFor(f, { github: "acme/first" })).toMatchObject({ status: 502, body: { error: "HTTP 403: no admin rights", created: [] } });
  });

  it("when creating fails partway, still names the labels already created and re-checks, so the row drops them", async () => {
    const missing = [DEFAULT_LABELS.spec, DEFAULT_LABELS.plan, DEFAULT_LABELS.tracking];
    const { f, have } = labelled({ "acme/first": ALL.filter((n) => !missing.includes(n)) });
    const create = f.github.createLabels;
    f.github.createLabels = async (repo, names) => {
      if (names[0] === DEFAULT_LABELS.plan) throw new Error("HTTP 502: bad gateway");
      return create(repo, names);
    };
    const reply = await createLabelsFor(f, { github: "acme/first" });
    expect(reply).toEqual({
      status: 502,
      body: { error: "HTTP 502: bad gateway", created: [DEFAULT_LABELS.spec], state: `missing labels: ${DEFAULT_LABELS.plan}, ${DEFAULT_LABELS.tracking}` },
    });
    expect(have["acme/first"]).toContain(DEFAULT_LABELS.spec);
    expect(watchedRepos(f).find((r) => r.github === "acme/first")?.state).toBe(`missing labels: ${DEFAULT_LABELS.plan}, ${DEFAULT_LABELS.tracking}`);
  });

  it("answers 404 when the factory has no shipit.yml", async () => {
    const { f } = labelled({});
    delete f.configPath;
    expect(await createLabelsFor(f, { github: "acme/first" })).toMatchObject({ status: 404 });
  });
});

describe("F3.1: stop watching", () => {
  it("removes the repo from shipit.yml with the rest and its comments kept, and answers 200", () => {
    const { f, file } = setup();
    const reply = removeRepo(f, "zeta/last");
    expect(reply).toEqual({ status: 200, body: { github: "zeta/last" } });
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("zeta/last");
    expect(text).not.toContain("# kept");
    for (const kept of ["# Queue", "# keep it low", "github: acme/first"]) expect(text).toContain(kept);
    expect(watchedRepos(f).map((r) => r.github)).toEqual(["acme/first"]);
  });

  it("matches the name without case, and leaves the running config alone (the next poll drops it)", () => {
    const { f } = setup();
    expect(removeRepo(f, "ACME/First").status).toBe(200);
    expect(watchedRepos(f).map((r) => r.github)).toEqual(["zeta/last"]);
    expect(f.config.repos.map((r) => r.github)).toEqual(["zeta/last"]);
  });

  it("answers 400 for a malformed owner/name and changes nothing", () => {
    const { f, file } = setup();
    const before = readFileSync(file, "utf8");
    for (const bad of ["", "acme", "acme/first/extra", "-x/y", "acme/fi rst", "acme/%00", "a/b?c", "a/b\n"]) {
      expect(removeRepo(f, bad).status, bad).toBe(400);
    }
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("answers 404 for a repo that isn't watched, and 404 when the factory has no shipit.yml", () => {
    const { f } = setup();
    expect(removeRepo(f, "acme/unknown").status).toBe(404);
    delete f.configPath;
    expect(removeRepo(f, "acme/first").status).toBe(404);
    expect(removeRepo(f, "acme").status).toBe(400);
  });

  it("answers 400 with the reason when it would leave no repo, and keeps the file", () => {
    const { f, file } = setup();
    expect(removeRepo(f, "acme/first").status).toBe(200);
    const before = readFileSync(file, "utf8");
    const reply = removeRepo(f, "zeta/last");
    expect(reply).toMatchObject({ status: 400, body: { error: expect.stringContaining("at least one repo") } });
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

describe("F3.2: a repo with work in flight is refused", () => {
  it.each([["building"], ["inReview"]] as const)("an issue %s as of the last poll answers 409 with the reason and changes nothing", (role) => {
    const { f, file } = setup();
    noteLabelled(f, "acme/first", role, true);
    const before = readFileSync(file, "utf8");
    const reply = removeRepo(f, "acme/first");
    expect(reply).toMatchObject({ status: 409, body: { error: expect.stringContaining("acme/first has running or in-review issues") } });
    expect(readFileSync(file, "utf8")).toBe(before);
    // Another repo is not affected.
    expect(removeRepo(f, "zeta/last").status).toBe(200);
  });

  it("a claimed or active run answers 409", () => {
    const { f } = setup();
    f.claimed.push({ repo: "acme/first", issue: 4, stage: null, gate: null } as never);
    expect(removeRepo(f, "acme/first")).toMatchObject({ status: 409, body: { error: expect.stringContaining("acme/first has running or in-review issues") } });
    f.claimed.length = 0;
    f.active.push({ repo: "acme/first", issue: 4 } as never);
    expect(removeRepo(f, "acme/first").status).toBe(409);
  });

  it("once the poll finds no building or in-review issue, it is removed", () => {
    const { f } = setup();
    noteLabelled(f, "acme/first", "inReview", true);
    expect(removeRepo(f, "acme/first").status).toBe(409);
    noteLabelled(f, "acme/first", "inReview", false);
    expect(removeRepo(f, "acme/first").status).toBe(200);
  });
});
