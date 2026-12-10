import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import type { RunRequest, RunResult } from "./runner.ts";

const LABELS = { ...DEFAULT_LABELS, ready: "q:ready", blocked: "q:blocked", building: "q:building", tracking: "q:tracking" };
const SLICE = "<!-- shipit-factory:slice -->";

/**
 * `repo`: where the issue lives, default acme/widget; GitHub lets a parent have sub-issues from other repos.
 * `actors`: who added each label (default `owner`); `removed`: labels whose latest event is a removal, by whom.
 */
type FakeIssue = Issue & { state: "OPEN" | "CLOSED"; parent?: number; comments: string[]; actors?: Record<string, string>; removed?: Record<string, string>; repo?: string };

const issue = (number: number, labels: string[], over: Partial<FakeIssue> = {}): FakeIssue =>
  ({ number, title: `#${number}`, body: "", createdAt: "2026-12-01T00:00:00Z", labels, state: "OPEN", comments: [], author: "owner", ...over });

/** A slice sub-issue of #7, as shipkit tracks it: the marker, and `Blocked by:` when it waits. */
const slice = (number: number, blockedBy: string | null, over: Partial<FakeIssue> = {}): FakeIssue =>
  issue(number, [], { parent: 7, body: `## Slice\n\nDo it.\n\n${blockedBy === null ? "" : `Blocked by: ${blockedBy}\n`}${SLICE}`, ...over });

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
}

/** One repo's issues in memory; each label was added by `owner`, an admin, unless `actors` names another. Records each label edit. */
function memoryGitHub(issues: FakeIssue[]) {
  const edits: { issue: number; add: string[]; remove: string[] }[] = [];
  const find = (n: number) => issues.find((i) => i.number === n)!;
  const github: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(_repo, label, state = "open") {
      return issues.filter((i) => (state === "all" || i.state === "OPEN") && i.labels.includes(label));
    },
    async setLabels(_repo, n, add, remove) {
      edits.push({ issue: n, add, remove });
      const i = find(n);
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add.filter((l) => !i.labels.includes(l))];
    },
    async subIssues(_repo, parent) {
      return issues.filter((i) => i.parent === parent).map((i) => ({ repo: i.repo ?? "acme/widget", number: i.number, state: i.state, labels: i.labels, body: i.body, author: i.author }));
    },
    async closeIssue(_repo, n, comment) {
      find(n).state = "CLOSED";
      if (comment !== undefined) find(n).comments.push(comment);
    },
    async comment(_repo, n, body) { find(n).comments.push(body); },
    async hasCommentWithMarker(_repo, n, marker) { return find(n).comments.some((c) => c.includes(marker)); },
    createIssue: async () => { throw new Error("no issues created here"); },
    addSubIssue: async () => {},
    linkedPr: async () => null,
    missingLabels: async () => [],
    createLabels: async () => {},
    labelActor: async (_repo, n, label, change = "added") =>
      change === "removed" ? find(n).removed?.[label] ?? null : find(n).removed?.[label] !== undefined ? null : find(n).actors?.[label] ?? "owner",
    viewer: async () => "factory-bot", comments: async () => [],
    permission: async (_repo, user) => (user === "owner" ? "admin" : "read"),
  };
  return { github, edits, find };
}

/** Deps with no claude: records each run started; git is real only where unblock.ts uses it (worktree removal). */
function deps(github: GitHub) {
  const requests: RunRequest[] = [];
  const d: PollDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async () => "created",
    startRun: (req) => {
      requests.push(req);
      return { result: new Promise<RunResult>(() => {}), logFile: "/logs/x.jsonl", stop() {} };
    },
    log: () => {},
    warn: (line) => { throw new Error(line); },
  };
  return { d, requests };
}

describe("unblock", () => {
  let root: string, clone: string, worktreeRoot: string;
  const wt = (n: number) => join(worktreeRoot, "acme-widget", `issue-${n}`);

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "factory-unblock-")));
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

  function factory(issues: FakeIssue[], concurrency = 0) {
    const gh = memoryGitHub(issues);
    const { d, requests } = deps(gh.github);
    const config: FactoryConfig = {
      pollIntervalSeconds: 60, concurrency, runTimeoutMinutes: 90, worktreeRoot, logDir: "/logs",
      models: {}, labels: LABELS, allowedTools: ["Read"], ui: { port: 0 }, repos: [{ github: "acme/widget", path: clone }],
    };
    return { f: createFactory(config, d), requests, ...gh };
  }

  it("F8.1: a marked waiting slice whose blockers are all closed sub-issues of the tracking parent gets ready", async () => {
    // No free slot, so the slice keeps ready rather than being claimed in the same poll.
    const { f, find, edits } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, null, { state: "CLOSED" }), slice(10, "#8, #9")]);
    await poll(f);
    expect(find(10).labels).toEqual([LABELS.ready]);
    expect(edits).toEqual([{ issue: 10, add: [LABELS.ready], remove: [] }]);
    // Some sub-issues are still open, so the parent stays.
    expect(find(7).state).toBe("OPEN");
    expect(find(7).comments).toEqual([]);
  });

  it("F8.1: reads blockers from the Blocked by line only; other issue numbers in the body don't hold a slice", async () => {
    const { f, edits } = factory([
      issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, null),
      slice(10, "#8", { body: `Tracker: #7 · Depends on #9\n\nBlocked by: #8\n${SLICE}` }),
    ]);
    await poll(f);
    expect(edits).toEqual([{ issue: 10, add: [LABELS.ready], remove: [] }]);
  });

  it("F8.1: an unmarked sub-issue (the deployment item) never gets ready, though its blockers closed", async () => {
    const { f, edits } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, "#8", { body: "Deploy\n\nBlocked by: #8" })]);
    await poll(f);
    expect(edits).toEqual([]);
  });

  it("F8.2: whichever blocker is open, first or last, the slice keeps waiting", async () => {
    const { f, edits } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, null), slice(10, "#9, #8"), slice(11, "#8, #9")]);
    await poll(f);
    expect(edits).toEqual([]);
  });

  it("F8.2: a blocker that isn't a sub-issue of the parent counts as open, even if it is closed elsewhere", async () => {
    const { f, edits } = factory([issue(7, [LABELS.tracking]), issue(30, [], { state: "CLOSED" }), slice(8, "#30")]);
    await poll(f);
    expect(edits).toEqual([]);
  });

  it("F8.3: a tracking parent with no sub-issues yet stays open, with its worktree", async () => {
    git(clone, ["worktree", "add", "-q", "--detach", wt(7), "trunk"]);
    const { f, find } = factory([issue(7, [LABELS.tracking])]);
    await poll(f);
    expect(find(7).state).toBe("OPEN");
    expect(find(7).comments).toEqual([]);
    expect(existsSync(wt(7))).toBe(true);
  });

  it("F8.2: a marked waiting slice with any blocker still open keeps its labels", async () => {
    const { f, find, edits } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, "#8", { labels: [LABELS.building] }), slice(10, "#8, #9")]);
    await poll(f);
    expect(find(10).labels).toEqual([]);
    expect(edits).toEqual([]);
  });

  it("F8.2: a blocker in another repo (owner/name#n) counts as open, never as this repo's #n", async () => {
    const { f, edits } = factory([issue(7, [LABELS.tracking]), slice(4, null, { state: "CLOSED" }), slice(8, null, { state: "CLOSED" }), slice(10, "#8, acme/api#4")]);
    await poll(f);
    expect(edits).toEqual([]);
  });

  it("F8.1: a slice that had ready before (its PR closed unmerged, or a human paused it) isn't readied again", async () => {
    // #9 was readied once: the latest ready event on it is a removal. #10 never had ready.
    const { f, edits } = factory([
      issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }),
      slice(9, "#8", { removed: { [LABELS.ready]: "owner" } }), slice(10, "#8"),
    ]);
    await poll(f);
    expect(edits).toEqual([{ issue: 10, add: [LABELS.ready], remove: [] }]);
  });

  it("F9: a sub-issue from another repo is neither a slice nor a blocker, so its number never readies an issue here", async () => {
    // acme/other#9 is a trusted, marked slice; acme/widget#9 (an outsider's issue, not a sub-issue) has the same number.
    // acme/other#8 is closed, but this repo's #8 is still open.
    const { f, edits } = factory([
      issue(7, [LABELS.tracking]), slice(8, null), slice(10, "#8"),
      slice(8, null, { repo: "acme/other", state: "CLOSED" }), slice(9, "#8", { repo: "acme/other", author: "factory-bot" }),
    ]);
    await poll(f);
    expect(edits).toEqual([]);
  });

  it("F8.3: an open sub-issue from another repo still keeps the parent open", async () => {
    const { f, find } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, null, { repo: "acme/other" })]);
    await poll(f);
    expect(find(7).state).toBe("OPEN");
  });

  it("F9: a marked slice opened by someone without write access is never readied, though its blockers closed", async () => {
    // Someone with triage access could link an outsider's issue, carrying the marker, under a trusted parent.
    const { f, find, edits } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, "#8", { author: "mallory" }), slice(10, "#8", { author: "factory-bot" })]);
    await poll(f);
    expect(find(9).labels).toEqual([]);
    expect(edits).toEqual([{ issue: 10, add: [LABELS.ready], remove: [] }]);
  });

  it("F8.3: a tracking parent whose sub-issues are all closed is closed with a comment listing them, and its worktree is removed", async () => {
    git(clone, ["worktree", "add", "-q", "--detach", wt(7), "trunk"]);
    const { f, find } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" }), slice(9, "#8", { state: "CLOSED" })]);
    await poll(f);
    expect(find(7).state).toBe("CLOSED");
    expect(find(7).comments).toHaveLength(1);
    expect(find(7).comments[0]).toMatch(/#8\b[^]*#9\b/);
    expect(existsSync(wt(7))).toBe(false);
    expect(git(clone, ["worktree", "list", "--porcelain"])).not.toContain("issue-7");
  });

  it("F8.3: keeps a parent's worktree that holds unsaved work, and the parent open, with one comment across polls", async () => {
    git(clone, ["worktree", "add", "-q", "--detach", wt(7), "trunk"]);
    writeFileSync(join(wt(7), "notes.md"), "unsaved\n");
    const { f, find } = factory([issue(7, [LABELS.tracking]), slice(8, null, { state: "CLOSED" })]);
    await poll(f);
    await poll(f);
    expect(find(7).state).toBe("OPEN");
    expect(find(7).comments).toHaveLength(1);
    expect(find(7).comments[0]).toContain(wt(7));
    expect(existsSync(join(wt(7), "notes.md"))).toBe(true);
  });

  it("F9: a tracking label added without write access unblocks nothing and closes nothing", async () => {
    const { f, find, edits } = factory([
      issue(7, [LABELS.tracking], { actors: { [LABELS.tracking]: "mallory" } }), slice(8, null, { state: "CLOSED" }), slice(9, "#8"),
      issue(20, [LABELS.tracking], { actors: { [LABELS.tracking]: "mallory" } }), slice(21, null, { state: "CLOSED", parent: 20 }),
    ]);
    await poll(f);
    expect(edits).toEqual([]);
    expect(find(20).state).toBe("OPEN");
    expect(find(7).comments).toEqual([expect.stringContaining(`\`${LABELS.tracking}\``)]);
  });

  it("F8.4: a tracking issue is never claimed, and no run starts for it, even with free slots", async () => {
    const { f, find, requests } = factory([issue(7, [LABELS.tracking]), slice(8, "#99")], 2);
    await poll(f);
    await poll(f);
    expect(requests).toEqual([]);
    expect(find(7).labels).toEqual([LABELS.tracking]);
    expect(f.claimed).toEqual([]);
  });
});
