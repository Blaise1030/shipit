import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, uiMarker } from "./actions.ts";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, type Factory } from "./poll.ts";
import { attachStatus, claimStatus, currentState, writeStatus } from "./status.ts";
import { mayActOn } from "./trust.ts";
import { settleGates } from "./gates.ts";

const w = "acme/widget";
const { spec, plan, awaitingApproval: AWAIT, approved: APPROVED, changesRequested: CHANGES, building } = DEFAULT_LABELS;
const MARKER = "<!-- shipit-factory:awaiting -->";
const PR = `https://github.com/${w}/pull/20`;
const SHA_TIE_ORDER = "9935c5520055";

type Comment = { author: string | null; body: string; createdAt?: string };
type FakeIssue = Issue & { comments: Comment[]; state?: "OPEN" | "CLOSED" };

/** A clock for comments: each one posted is a second after the last, from 2026-12-10. */
let clock = 0;
const nextTime = () => new Date(Date.UTC(2026, 11, 10) + 1000 * ++clock).toISOString();

/**
 * One repo's issues in memory, a PR among them (GitHub serves a PR as an issue too): setLabels really
 * changes them and comment really posts, as `factory`, the factory's own login, at the next clock time.
 * `failLabels` makes the next that many setLabels calls throw. `events` is the label events feed: empty
 * unless a test fills it.
 */
function memoryGitHub(issues: FakeIssue[]) {
  const calls: string[] = [];
  const events = new Map<string, string>();
  let failLabels = 0;
  const find = (n: number) => {
    const i = issues.find((x) => x.number === n);
    if (!i) throw new Error(`gh: no issue #${n}`);
    return i;
  };
  const github: GitHub = {
    async issuesWithLabel(_repo, label) { return issues.filter((i) => i.labels.includes(label) && i.state !== "CLOSED"); },
    async issue(_repo, n) {
      calls.push(`issue ${n}`);
      const { comments: _c, ...rest } = find(n);
      return { ...rest, state: rest.state ?? "OPEN" };
    },
    async setLabels(_repo, n, add, remove) {
      calls.push(`setLabels ${n} +${add.join(",")} -${remove.join(",")}`);
      if (failLabels > 0) {
        failLabels--;
        throw new Error("HTTP 502: Server Error");
      }
      const i = find(n);
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add.filter((l) => !i.labels.includes(l))];
    },
    async comment(_repo, n, body) { calls.push(`comment ${n}`); find(n).comments.push({ author: "factory", body, createdAt: nextTime() }); },
    async hasCommentWithMarker(_repo, n, marker) { return find(n).comments.some((c) => c.body.includes(marker)); },
    // Like a network read: what was there when asked, answered a little later.
    async comments(_repo, n) { const seen = [...find(n).comments]; await new Promise((r) => setTimeout(r, 5)); return seen; },
    linkedPr: async () => null,
    missingLabels: async () => [], createLabels: async () => {},
    createIssue: async () => { throw new Error("no issues created here"); }, subIssues: async () => [], closeIssue: async () => {}, addSubIssue: async () => {},
    labelActor: async (_repo, n, label) => events.get(`${n} ${label}`) ?? null,
    permission: async (_repo, user) => (user === "owner" ? "admin" : "none"),
    viewer: async () => "factory",
  };
  return { github, calls, events, failNextLabels: (n: number) => { failLabels = n; } };
}

const awaitingComment = (doc: "spec" | "plan", pr = PR, author = "factory"): Comment =>
  ({ author, createdAt: nextTime(), body: `${MARKER}\nThe ${doc} is ready for your approval.\n\n- Document: \`docs/${doc}s/x.md\`\n- PR: ${pr}\n` });

/** A spec or plan awaiting approval, with the factory's awaiting comment naming PR #20. */
const awaiting = (number: number, stage: string, labels: string[] = []): FakeIssue => ({
  number, title: `Feature ${number}`, body: "", createdAt: `2026-12-0${number}T00:00:00Z`, labels: [stage, AWAIT, ...labels],
  comments: [awaitingComment(stage === spec ? "spec" : "plan")],
});
const pr20 = (): FakeIssue => ({ number: 20, title: "PR 20", body: "", createdAt: "2026-12-01T00:00:00Z", labels: [], comments: [] });

function config(): FactoryConfig {
  return {
    pollIntervalSeconds: 60, concurrency: 1, runTimeoutMinutes: 90, worktreeRoot: "/wt", logDir: "/logs",
    models: {}, labels: DEFAULT_LABELS, allowedTools: ["Read"], ui: { port: 0 }, repos: [{ github: w, path: "/src/widget" }],
  };
}

function factory(github: GitHub): Factory {
  return createFactory(config(), {
    github, startRun: () => { throw new Error("no runs"); }, fetchDefaultTip: async () => "abc", readAtCommit: async () => null,
    ensureWorktree: async () => "created", log: () => {}, warn: () => {},
  });
}

const labelsOf = (issues: FakeIssue[], n: number) => issues.find((i) => i.number === n)!.labels;
const commentsOf = (issues: FakeIssue[], n: number) => issues.find((i) => i.number === n)!.comments.map((c) => c.body);

describe("POST /api/actions: approve and request changes", () => {
  it("F3.1: Approve on a spec or plan awaiting approval adds approved, and changes nothing else", async () => {
    const issues = [awaiting(7, spec), awaiting(8, plan), pr20()];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    expect(await act(f, { repo: w, issue: 7, action: "approve" })).toEqual({ status: 204 });
    expect(await act(f, { repo: w, issue: 8, action: "approve" })).toEqual({ status: 204 });

    expect(labelsOf(issues, 7)).toEqual([spec, AWAIT, APPROVED]);
    expect(labelsOf(issues, 8)).toEqual([plan, AWAIT, APPROVED]);
    // No comment anywhere: an approval is the label alone.
    expect(gh.calls.filter((c) => c.startsWith("comment"))).toEqual([]);
  });

  it("F3.2: Request changes posts the text on the PR named in the factory's awaiting comment, then adds changes requested", async () => {
    // A later awaiting-marked comment by someone else names another PR: only the factory's own counts.
    const doc = awaiting(8, plan);
    doc.comments.push(awaitingComment("plan", `https://github.com/${w}/pull/66`, "mallory"));
    const issues = [doc, pr20(), { ...pr20(), number: 66, title: "PR 66" }];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    expect(await act(f, { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" })).toEqual({ status: 204 });

    expect(commentsOf(issues, 20)).toEqual([`Tie order?\n\n${uiMarker("requestChanges", "Tie order?")}`]);
    expect(commentsOf(issues, 66)).toEqual([]);
    expect(labelsOf(issues, 8)).toEqual([plan, AWAIT, CHANGES]);
    // The comment first, then the label: a failed comment never leaves a label without its reason.
    expect(gh.calls.filter((c) => !c.startsWith("issue"))).toEqual(["comment 20", `setLabels 8 +${CHANGES} -`]);
  });

  it("F3.6: Request changes with empty or whitespace-only text answers 400, and nothing is read, posted or labelled", async () => {
    const issues = [awaiting(8, plan), pr20()];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    for (const text of [undefined, "", "   \n\t "]) {
      const reply = await act(f, { repo: w, issue: 8, action: "requestChanges", ...(text === undefined ? {} : { text }) });
      expect(reply).toMatchObject({ status: 400 });
    }
    expect(gh.calls).toEqual([]);
    expect(labelsOf(issues, 8)).toEqual([plan, AWAIT]);
  });

  it("answers 400 to a body that isn't one of its actions on a configured repo, before calling GitHub", async () => {
    const gh = memoryGitHub([awaiting(7, spec)]);
    const f = factory(gh.github);
    for (const body of [null, "approve", {}, { repo: "evil/repo", issue: 7, action: "approve" }, { repo: w, issue: "7", action: "approve" },
      { repo: w, issue: 0, action: "approve" }, { repo: w, issue: 7, action: "merge" }, { repo: w, issue: 7, action: "requestChanges", text: 5 },
      { repo: w, issue: 7, action: "requestChanges", text: "x".repeat(60_001) }]) {
      expect(await act(f, body)).toMatchObject({ status: 400 });
    }
    expect(gh.calls).toEqual([]);
  });

  it("F3.7: an action whose issue no longer has the labels it needs answers 409 with its stage and wait, read from GitHub, and changes nothing", async () => {
    // #7 lost awaiting approval; #8 is building; #9 is closed; #10 has no stage label, only in review; #11 has no labels.
    const lost: FakeIssue = { ...awaiting(7, spec), labels: [spec] };
    const runningPlan = awaiting(8, plan, [building]);
    const closed: FakeIssue = { ...awaiting(9, spec), state: "CLOSED" };
    const plain: FakeIssue = { ...awaiting(10, spec), labels: ["factory:in-review"] };
    const bare: FakeIssue = { ...awaiting(11, spec), labels: [] };
    const issues = [lost, runningPlan, closed, plain, bare, pr20()];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    expect(await act(f, { repo: w, issue: 7, action: "approve" })).toEqual({ status: 409, body: { stage: "spec", wait: "waits for a free slot" } });
    expect(await act(f, { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" })).toEqual({ status: 409, body: { stage: "plan", wait: "running" } });
    expect(await act(f, { repo: w, issue: 9, action: "approve" })).toEqual({ status: 409, body: { stage: "spec", wait: "closed" } });
    expect(await act(f, { repo: w, issue: 10, action: "approve" })).toEqual({ status: 409, body: { stage: null, wait: "in review" } });
    expect(await act(f, { repo: w, issue: 11, action: "approve" })).toEqual({ status: 409, body: { stage: null, wait: "waits for the ready label" } });

    expect(gh.calls.filter((c) => !c.startsWith("issue"))).toEqual([]);
    expect(labelsOf(issues, 7)).toEqual([spec]);
    expect(commentsOf(issues, 20)).toEqual([]);
  });

  it("F3.7: Request changes with no PR in the factory's awaiting comment answers 409 and posts nothing", async () => {
    const doc: FakeIssue = { ...awaiting(8, plan), comments: [awaitingComment("plan", PR, "mallory")] };
    const issues = [doc, pr20()];
    const gh = memoryGitHub(issues);

    const reply = await act(factory(gh.github), { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" });

    expect(reply).toEqual({ status: 409, body: { stage: "plan", wait: "waits for your approval (plan)", error: "no PR in the factory's awaiting comment" } });
    expect(gh.calls.filter((c) => !c.startsWith("issue"))).toEqual([]);
  });

  it("F3.8: a comment that posted and a label that failed answers 502; resending labels it without a second comment", async () => {
    const issues = [awaiting(8, plan), pr20()];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);
    gh.failNextLabels(1);

    const first = await act(f, { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" });
    expect(first).toEqual({ status: 502, body: { error: "Comment posted; label not added: HTTP 502: Server Error" } });
    expect(commentsOf(issues, 20)).toHaveLength(1);
    expect(commentsOf(issues, 20)[0]).toMatch(/\n<!-- shipit-factory:ui requestChanges [0-9a-f]{12} -->$/);
    expect(labelsOf(issues, 8)).toEqual([plan, AWAIT]);

    expect(await act(f, { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" })).toEqual({ status: 204 });
    expect(commentsOf(issues, 20)).toHaveLength(1);
    expect(labelsOf(issues, 8)).toEqual([plan, AWAIT, CHANGES]);
  });

  it("F3.8: only the factory's own marked comment since the latest awaiting comment counts as already posted", async () => {
    const issues = [awaiting(8, plan), pr20()];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);
    const marker = uiMarker("requestChanges", "Tie order?");
    // Someone else planted the marker on the PR: it doesn't stop the owner's comment.
    issues[1]!.comments.push({ author: "mallory", body: `planted\n${marker}`, createdAt: nextTime() });

    expect(await act(f, { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" })).toEqual({ status: 204 });
    expect(issues[1]!.comments.filter((c) => c.author === "factory").map((c) => c.body)).toEqual([`Tie order?\n\n${marker}`]);

    // The revise run ends awaiting approval again, on the same PR: a new round. The same text is a new request, posted again.
    issues[0]!.labels = [plan, AWAIT];
    issues[0]!.comments.push(awaitingComment("plan"));
    expect(await act(f, { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" })).toEqual({ status: 204 });
    expect(issues[1]!.comments.filter((c) => c.author === "factory")).toHaveLength(2);
  });

  it("F3.8: two requests at once for the same issue post one comment", async () => {
    const issues = [awaiting(8, plan), pr20()];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);
    const send = () => act(f, { repo: w, issue: 8, action: "requestChanges", text: "Tie order?" });

    expect(await Promise.all([send(), send()])).toEqual([{ status: 204 }, { status: 204 }]);
    expect(commentsOf(issues, 20)).toHaveLength(1);
  });

  it("F3.8: the ui marker is the action and the first 12 hex of the text's sha256", () => {
    // From `printf "Tie order?" | shasum -a 256`, run by hand.
    expect(uiMarker("requestChanges", "Tie order?")).toMatch(/^<!-- shipit-factory:ui requestChanges [0-9a-f]{12} -->$/);
    expect(uiMarker("requestChanges", "Tie order?")).toBe(`<!-- shipit-factory:ui requestChanges ${SHA_TIE_ORDER} -->`);
    expect(uiMarker("requestChanges", "Tie order!")).not.toBe(uiMarker("requestChanges", "Tie order?"));
    expect(uiMarker("answer", "Tie order?")).not.toBe(uiMarker("requestChanges", "Tie order?"));
  });

  it("F3.9: a label the action added is trusted by the next claim while the events feed doesn't show it yet", async () => {
    const issues = [awaiting(7, spec), awaiting(8, spec), awaiting(9, spec), awaiting(5, plan), pr20()];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    expect(await act(f, { repo: w, issue: 7, action: "approve" })).toEqual({ status: 204 });
    // The control: the same label added by hand, with the same empty feed, isn't trusted.
    await gh.github.setLabels(w, 8, [APPROVED], []);

    // The feed shows no actor for approved yet; without the record, mayActOn would call it untrusted and comment.
    expect(await mayActOn(f, w, 7, APPROVED)).toBe("yes");
    expect(commentsOf(issues, 7)).toHaveLength(1);
    expect(await mayActOn(f, w, 8, APPROVED)).toBe("no");

    // settleGates trusts it too: #9's approval from the UI moves the spec to plan.
    expect(await act(f, { repo: w, issue: 9, action: "approve" })).toEqual({ status: 204 });
    await settleGates(f);
    expect(labelsOf(issues, 9)).toEqual([plan]);

    // A label that failed to go on records nothing.
    gh.failNextLabels(1);
    expect(await act(f, { repo: w, issue: 5, action: "requestChanges", text: "Tie order?" })).toMatchObject({ status: 502 });
    expect(await mayActOn(f, w, 5, CHANGES)).toBe("no");
  });
});

const { question: QUESTION, answered: ANSWERED, blocked: BLOCKED, ready: READY } = DEFAULT_LABELS;
const issueOf = (number: number, labels: string[], extra: Partial<FakeIssue> = {}): FakeIssue =>
  ({ number, title: `Issue ${number}`, body: "", createdAt: "2026-12-01T00:00:00Z", labels, comments: [], ...extra });

describe("POST /api/actions: answer and retry", () => {
  it("F3.3: Answer on an open question posts the answer on the question, with the ui marker, then adds answered", async () => {
    const issues = [issueOf(21, [QUESTION])];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    expect(await act(f, { repo: w, issue: 21, action: "answer", text: "Alphabetic" })).toEqual({ status: 204 });

    expect(commentsOf(issues, 21)).toEqual([`Alphabetic\n\n${uiMarker("answer", "Alphabetic")}`]);
    expect(labelsOf(issues, 21)).toEqual([QUESTION, ANSWERED]);
    // The comment first, then the label: answered never goes on without its answer.
    expect(gh.calls.filter((c) => !c.startsWith("issue"))).toEqual(["comment 21", `setLabels 21 +${ANSWERED} -`]);
    // F3.9: the next poll trusts answered while the events feed doesn't show it yet.
    expect(await mayActOn(f, w, 21, ANSWERED)).toBe("yes");
  });

  it("F3.3: Answer refuses blank text (400), and an issue that isn't an open, unanswered question (409); a failed label resends without a second comment", async () => {
    const issues = [issueOf(21, [QUESTION]), issueOf(22, [QUESTION, ANSWERED]), issueOf(23, [QUESTION], { state: "CLOSED" }), issueOf(24, [READY])];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    expect(await act(f, { repo: w, issue: 21, action: "answer", text: "  " })).toMatchObject({ status: 400 });
    expect(await act(f, { repo: w, issue: 22, action: "answer", text: "Alphabetic" })).toEqual({ status: 409, body: { stage: null, wait: "answered: closes on the next poll" } });
    expect(await act(f, { repo: w, issue: 23, action: "answer", text: "Alphabetic" })).toEqual({ status: 409, body: { stage: null, wait: "closed" } });
    expect(await act(f, { repo: w, issue: 24, action: "answer", text: "Alphabetic" })).toEqual({ status: 409, body: { stage: null, wait: "waits for a free slot" } });
    expect(gh.calls.filter((c) => !c.startsWith("issue"))).toEqual([]);

    gh.failNextLabels(1);
    expect(await act(f, { repo: w, issue: 21, action: "answer", text: "Alphabetic" })).toEqual({ status: 502, body: { error: "Comment posted; label not added: HTTP 502: Server Error" } });
    expect(await act(f, { repo: w, issue: 21, action: "answer", text: "Alphabetic" })).toEqual({ status: 204 });
    expect(commentsOf(issues, 21)).toHaveLength(1);
    expect(labelsOf(issues, 21)).toEqual([QUESTION, ANSWERED]);
  });

  it("F3.4: Retry does what retryHow tells a human: a blocked stage issue loses blocked; a blocked ready issue or slice gets ready", async () => {
    // #35 a request; #36 a slice: as the factory sees it, an issue that lost ready at its claim, like #31.
    const issues = [issueOf(30, [spec, BLOCKED]), issueOf(33, [plan, AWAIT, APPROVED, BLOCKED]), issueOf(35, [DEFAULT_LABELS.request, BLOCKED]), issueOf(31, [BLOCKED]), issueOf(36, [BLOCKED], { title: "Slice 36" })];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    for (const n of [30, 33, 35, 31, 36]) expect(await act(f, { repo: w, issue: n, action: "retry" })).toEqual({ status: 204 });

    expect(labelsOf(issues, 30)).toEqual([spec]);
    expect(labelsOf(issues, 33)).toEqual([plan, AWAIT, APPROVED]);
    // The claim removes blocked along with ready.
    expect(labelsOf(issues, 35)).toEqual([DEFAULT_LABELS.request]);
    expect(labelsOf(issues, 31)).toEqual([BLOCKED, READY]);
    expect(labelsOf(issues, 36)).toEqual([BLOCKED, READY]);
    expect(gh.calls.filter((c) => !c.startsWith("issue"))).toEqual([`setLabels 30 + -${BLOCKED}`, `setLabels 33 + -${BLOCKED}`, `setLabels 35 + -${BLOCKED}`, `setLabels 31 +${READY} -`, `setLabels 36 +${READY} -`]);
    // F3.9: the claim trusts the ready it added while the events feed doesn't show it yet.
    expect(await mayActOn(f, w, 31, READY)).toBe("yes");
  });

  it("F3.4: Retry on an issue that isn't blocked, is building, is ready again or is closed answers 409 and changes nothing", async () => {
    const issues = [issueOf(30, [spec]), issueOf(31, [BLOCKED, building]), issueOf(32, [BLOCKED, READY]), issueOf(34, [BLOCKED], { state: "CLOSED" })];
    const gh = memoryGitHub(issues);
    const f = factory(gh.github);

    expect(await act(f, { repo: w, issue: 30, action: "retry" })).toEqual({ status: 409, body: { stage: "spec", wait: "waits for a free slot" } });
    expect(await act(f, { repo: w, issue: 31, action: "retry" })).toEqual({ status: 409, body: { stage: null, wait: "running" } });
    expect(await act(f, { repo: w, issue: 32, action: "retry" })).toEqual({ status: 409, body: { stage: null, wait: "waits for a free slot" } });
    expect(await act(f, { repo: w, issue: 34, action: "retry" })).toEqual({ status: 409, body: { stage: null, wait: "closed" } });
    expect(gh.calls.filter((c) => !c.startsWith("issue"))).toEqual([]);
  });
});

describe("F3.10: a successful action shows pending until the next poll", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "actions-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("marks the acted-on node pending with the action's name, with a new etag and row fingerprint; the next poll replaces it", async () => {
    const issues = [awaiting(7, spec), awaiting(8, plan), pr20()];
    const gh = memoryGitHub(issues);
    // Gate labels the owner adds count as theirs once the feed shows them.
    gh.events.set(`7 ${APPROVED}`, "owner");
    const f = factory(gh.github);
    const claim = claimStatus(join(dir, "status.json"));
    if (!claim.ok) throw new Error("status file taken");
    attachStatus(f, claim.holder);
    await writeStatus(f);
    const before = currentState(f)!;
    const node = (s: typeof before, n: number) => s.rows.find((r) => r.issue === n)!.nodes.find((x) => x.kind === (n === 7 ? "spec" : "plan"))!;
    expect(node(before, 7)).toMatchObject({ state: "yourTurn", doc: "spec" });

    expect(await act(f, { repo: w, issue: 7, action: "approve" })).toEqual({ status: 204 });

    const after = currentState(f)!;
    expect(node(after, 7)).toMatchObject({ state: "pending", pending: "approve" });
    expect(after.etag).not.toBe(before.etag);
    expect(after.rows[0]!.fingerprint).not.toBe(before.rows[0]!.fingerprint);
    // Only the acted-on node changes.
    expect(node(after, 8)).toEqual(node(before, 8));
    expect(after.rows[1]).toEqual(before.rows[1]);

    // The next poll's state replaces it: #7 now has a trusted approval, so it waits for a slot.
    await writeStatus(f);
    expect(node(currentState(f)!, 7)).toMatchObject({ state: "waiting", wait: "waits for a free slot" });
    expect(node(currentState(f)!, 7).pending).toBeUndefined();
  });
});
