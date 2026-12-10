import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, WORKTREE_KEPT_MARKER } from "./cleanup.ts";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, LinkedPr } from "./github.ts";
import type { Factory } from "./poll.ts";

type Claim = Factory["claimed"][number];

const LABELS = { ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", inReview: "q:review" };

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
}

interface MemoryIssue { repo?: string; number: number; labels: string[]; pr: LinkedPr | null; comments: string[] }

/** GitHub as issues in memory (repo acme/widget unless set): labels and comments really change. */
function memoryGitHub(issues: MemoryIssue[]) {
  const inRepo = (repo: string) => issues.filter((i) => (i.repo ?? "acme/widget") === repo);
  const find = (repo: string, n: number) => inRepo(repo).find((i) => i.number === n)!;
  const github: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(repo, label) {
      return inRepo(repo).filter((i) => i.labels.includes(label)).map((i) => ({ number: i.number, title: "", body: "", createdAt: "", labels: i.labels }));
    },
    async setLabels(repo, n, add, remove) {
      const i = find(repo, n);
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add];
    },
    async linkedPr(repo, n) { return find(repo, n).pr; },
    async comment(repo, n, body) { find(repo, n).comments.push(body); },
    async hasCommentWithMarker(repo, n, marker) { return find(repo, n).comments.some((c) => c.includes(marker)); },
    missingLabels: async () => [],
    createLabels: async () => {}, createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
    // Every label was added by an admin, so the trust check (trust.ts) lets each one through.
    labelActor: async () => "owner",
    viewer: async () => "owner", comments: async () => [],
    permission: async () => "admin",
  };
  return github;
}

const merged = (n: number): LinkedPr => ({ url: `https://github.com/acme/widget/pull/${n}`, state: "MERGED" });
const closed = (n: number): LinkedPr => ({ url: `https://github.com/acme/widget/pull/${n}`, state: "CLOSED" });

describe("cleanup", () => {
  let root: string, clone: string, worktreeRoot: string;
  const wt = (n: number) => join(worktreeRoot, "acme-widget", `issue-${n}`);
  const listed = () => git(clone, ["worktree", "list", "--porcelain"]).match(/^worktree .*$/gm)!.map((l) => l.slice("worktree ".length));

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "factory-cleanup-")));
    const origin = join(root, "origin.git");
    clone = join(root, "clone");
    worktreeRoot = join(root, "worktrees");
    git(root, ["init", "-q", "--bare", "-b", "trunk", origin]);
    mkdirSync(clone);
    git(clone, ["init", "-q", "-b", "trunk"]);
    writeFileSync(join(clone, "a"), "a");
    git(clone, ["add", "a"]);
    git(clone, ["commit", "-q", "-m", "a"]);
    git(clone, ["remote", "add", "origin", origin]);
    git(clone, ["push", "-q", "-u", "origin", "trunk"]);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function factory(issues: MemoryIssue[], repos = [{ github: "acme/widget", path: clone }]) {
    const warnings: string[] = [];
    const config = { worktreeRoot, labels: LABELS, repos } as unknown as FactoryConfig;
    const f = { config, github: memoryGitHub(issues), log: () => {}, warn: (l: string) => { warnings.push(l); }, claimed: [] as Claim[], active: [] as Claim[] };
    return { f, warnings };
  }

  // A kept worktree's issue stays in review; the owner can add ready to it again, and the
  // new run works in that same worktree while the old PR still reads merged or closed.
  for (const busy of ["claimed", "active"] as const) {
    it(`leaves the worktree of an issue that is ${busy} for a new run alone`, async () => {
      addWorktree(7);
      const issues = [{ number: 7, labels: [LABELS.building, LABELS.inReview], pr: merged(8), comments: [] }];
      const { f } = factory(issues);
      f[busy].push({ repo: "acme/widget", clone, issue: 7, stage: null, gate: null, models: {} });
      await cleanup(f);
      expect(listed()).toEqual([clone, wt(7)]);
      expect(issues[0]!.labels).toEqual([LABELS.building, LABELS.inReview]);
    });
  }

  it("F2.8: keeps the worktree of a merged issue while a terminal session is open in it, and removes it once the session ends", async () => {
    addWorktree(7);
    addWorktree(8);
    const issues = [
      { number: 7, labels: [LABELS.inReview], pr: merged(9), comments: [] },
      { number: 8, labels: [LABELS.inReview], pr: merged(10), comments: [] },
    ];
    const { f } = factory(issues);
    let open = true;
    (f as { held?: (repo: string, issue: number) => boolean }).held = (repo, n) => open && repo === "acme/widget" && n === 7;
    await cleanup(f);
    expect(listed()).toEqual([clone, wt(7)]);
    expect(issues[0]!.labels).toEqual([LABELS.inReview]); // still in review, so the next poll tries again
    open = false;
    await cleanup(f);
    expect(listed()).toEqual([clone]);
  });

  it("with two repos, removes and prunes in the clone of the issue's own repo only", async () => {
    const gadget = join(root, "gadget");
    git(root, ["clone", "-q", join(root, "origin.git"), gadget]);
    const gadgetWt = (n: number) => join(worktreeRoot, "acme-gadget", `issue-${n}`);
    const gadgetListed = () => git(gadget, ["worktree", "list", "--porcelain"]).match(/^worktree .*$/gm)!.map((l) => l.slice("worktree ".length));
    git(gadget, ["worktree", "add", "-q", "--detach", gadgetWt(5), "trunk"]);
    git(gadget, ["worktree", "add", "-q", "--detach", gadgetWt(98), "trunk"]);
    rmSync(gadgetWt(98), { recursive: true, force: true }); // stale in gadget
    addWorktree(5); // widget's own issue 5, whose PR is still open
    const issues = [
      { repo: "acme/widget", number: 5, labels: [LABELS.inReview], pr: { url: "https://github.com/acme/widget/pull/6", state: "OPEN" as const }, comments: [] },
      { repo: "acme/gadget", number: 5, labels: [LABELS.inReview], pr: merged(6), comments: [] },
    ];
    const { f, warnings } = factory(issues, [{ github: "acme/widget", path: clone }, { github: "acme/gadget", path: gadget }]);
    await cleanup(f);
    expect(warnings).toEqual([]);
    expect(gadgetListed()).toEqual([gadget]);
    expect(listed()).toEqual([clone, wt(5)]);
    expect(issues.map((i) => i.labels)).toEqual([[LABELS.inReview], []]);
  });

  const addWorktree = (n: number) => git(clone, ["worktree", "add", "-q", "--detach", wt(n), "trunk"]);

  it("F4.1: removes a merged PR's worktree, prunes the repo's worktrees and takes in-review off", async () => {
    addWorktree(7);
    addWorktree(99);
    rmSync(wt(99), { recursive: true, force: true }); // stale: only a prune clears it
    const issues = [{ number: 7, labels: ["bug", LABELS.inReview], pr: merged(8), comments: [] }];
    const { f, warnings } = factory(issues);
    await cleanup(f);
    expect(warnings).toEqual([]);
    expect(existsSync(wt(7))).toBe(false);
    expect(listed()).toEqual([clone]);
    expect(issues[0]!.labels).toEqual(["bug"]);
    expect(issues[0]!.comments).toEqual([]);
  });

  it("F4.2: removes a closed-without-merge PR's worktree, prunes, and comments once how to try again", async () => {
    addWorktree(7);
    addWorktree(99);
    rmSync(wt(99), { recursive: true, force: true }); // stale: only a prune clears it
    const issues = [{ number: 7, labels: [LABELS.inReview], pr: closed(8), comments: [] }];
    const { f } = factory(issues);
    await cleanup(f);
    await cleanup(f);
    expect(existsSync(wt(7))).toBe(false);
    expect(listed()).toEqual([clone]);
    expect(issues[0]!.labels).toEqual([]);
    expect(issues[0]!.comments).toEqual(["PR closed without merge; worktree removed. Add q:ready to try again."]);
  });

  it("leaves an issue alone while its PR is open or it has none", async () => {
    addWorktree(7);
    addWorktree(9);
    const issues = [
      { number: 7, labels: [LABELS.inReview], pr: { url: "https://github.com/acme/widget/pull/8", state: "OPEN" as const }, comments: [] },
      { number: 9, labels: [LABELS.inReview], pr: null, comments: [] },
    ];
    const { f } = factory(issues);
    await cleanup(f);
    expect(listed()).toEqual([clone, wt(7), wt(9)]);
    expect(issues.map((i) => [i.labels, i.comments])).toEqual([[[LABELS.inReview], []], [[LABELS.inReview], []]]);
  });

  it("takes in-review off a merged issue whose worktree is already gone", async () => {
    const issues = [{ number: 7, labels: [LABELS.inReview], pr: merged(8), comments: [] }];
    const { f, warnings } = factory(issues);
    await cleanup(f);
    expect(warnings).toEqual([]);
    expect(issues[0]!.labels).toEqual([]);
  });

  it("removes a worktree whose commits are all pushed to a branch on the remote", async () => {
    addWorktree(7);
    writeFileSync(join(wt(7), "b"), "b");
    git(wt(7), ["add", "b"]);
    git(wt(7), ["commit", "-q", "-m", "b"]);
    git(wt(7), ["push", "-q", "origin", "HEAD:refs/heads/feat-b"]);
    const issues = [{ number: 7, labels: [LABELS.inReview], pr: merged(8), comments: [] }];
    const { f } = factory(issues);
    await cleanup(f);
    expect(existsSync(wt(7))).toBe(false);
    expect(issues[0]!.labels).toEqual([]);
  });

  it("removes a worktree whose only extra files are ignored ones, like an npm install's node_modules", async () => {
    addWorktree(7);
    writeFileSync(join(clone, ".git", "info", "exclude"), "node_modules\n");
    mkdirSync(join(wt(7), "node_modules"));
    writeFileSync(join(wt(7), "node_modules", "x.js"), "x");
    const issues = [{ number: 7, labels: [LABELS.inReview], pr: merged(8), comments: [] }];
    const { f, warnings } = factory(issues);
    await cleanup(f);
    expect(warnings).toEqual([]);
    expect(existsSync(wt(7))).toBe(false);
    expect(issues[0]!.labels).toEqual([]);
  });

  describe("F4.3: keeps a worktree with work that exists nowhere else", () => {
    const cases: [string, (path: string) => void][] = [
      ["a changed tracked file", (p) => writeFileSync(join(p, "a"), "edited")],
      ["an untracked file", (p) => writeFileSync(join(p, "notes"), "new")],
      ["a commit on a local branch on no remote", (p) => { git(p, ["switch", "-q", "-c", "issue-7"]); writeFileSync(join(p, "b"), "b"); git(p, ["add", "b"]); git(p, ["commit", "-q", "-m", "b"]); }],
    ];
    for (const [what, dirty] of cases) for (const pr of [merged(8), closed(8)]) {
      it(`with ${what} and a ${pr.state.toLowerCase()} PR: keeps it, stays in review, and comments the path once with the marker`, async () => {
        addWorktree(7);
        dirty(wt(7));
        const issues = [{ number: 7, labels: [LABELS.inReview], pr, comments: [] as string[] }];
        const { f } = factory(issues);
        await cleanup(f);
        await cleanup(f);
        expect(listed()).toEqual([clone, wt(7)]);
        expect(issues[0]!.labels).toEqual([LABELS.inReview]);
        expect(issues[0]!.comments).toHaveLength(1);
        expect(issues[0]!.comments[0]).toContain(wt(7));
        expect(issues[0]!.comments[0]).toContain("<!-- shipit-factory:worktree-kept -->");
      });
    }

    it("doesn't comment again when a marker comment is already there, say from an earlier factory", async () => {
      addWorktree(7);
      writeFileSync(join(wt(7), "notes"), "new");
      const earlier = `kept ${WORKTREE_KEPT_MARKER}`;
      const issues = [{ number: 7, labels: [LABELS.inReview], pr: merged(8), comments: ["hi", earlier] }];
      await cleanup(factory(issues).f);
      expect(issues[0]!.comments).toEqual(["hi", earlier]);
    });
  });

  it("still cleans up the other issues when one fails, and warns about that one", async () => {
    addWorktree(7);
    addWorktree(9);
    const issues = [
      { number: 7, labels: [LABELS.inReview], pr: merged(8), comments: [] },
      { number: 9, labels: [LABELS.inReview], pr: merged(10), comments: [] },
    ];
    const { f, warnings } = factory(issues);
    const linkedPr = f.github.linkedPr;
    f.github.linkedPr = async (repo, n) => { if (n === 7) throw new Error("gh: network down"); return linkedPr(repo, n); };
    await cleanup(f);
    expect(listed()).toEqual([clone, wt(7)]);
    expect(issues.map((i) => i.labels)).toEqual([[LABELS.inReview], []]);
    expect(warnings.join("\n")).toMatch(/acme\/widget#7.*network down/);
  });
});
