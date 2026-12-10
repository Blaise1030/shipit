// What the factory is doing (F6): ~/.shipit/status.json, written each poll, read by
// `shipit-factory status`. The file is internal (part 3 defines any public shape). It is also the
// single-instance lock (F6.3): a factory holds it from start to stop, and a file whose pid is
// alive means a factory is running.
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expandHome, type RepoConfig } from "./config.ts";
import type { GitHub, Issue, LinkedPr, SubIssue } from "./github.ts";
import { buildState, withPending, type State } from "./graph.ts";
import type { Factory } from "./poll.ts";
import { oldestFirst } from "./queue.ts";
import { lastState } from "./repoHealth.ts";
import type { Run } from "./runner.ts";
import { conflicting, stageOf, type Stage } from "./stages.ts";
import { questionsOf } from "./questions.ts";
import { trusted } from "./trust.ts";
import { blockersOf } from "./unblock.ts";
import { noteLabelled } from "./settings.ts";

export interface IssueRef { number: number; title: string }
/** `startedAt` and `logFile` are null for an issue labelled building with no run in this factory. */
export interface RunningIssue extends IssueRef { startedAt: string | null; logFile: string | null }
/**
 * F12.1: a request or feature, its stage, and its wait as printed: `running`, `blocked`, or `waits for `
 * `a free slot`, `questions #a, #b`, `your approval (spec|plan)`, `slices #a, #b (<closed> of <all> closed)`
 * or `slices: none yet`; `conflicting labels …` (rule 4); `can't tell: <why>` when its sub-issues couldn't be read.
 */
export interface StageIssue extends IssueRef { stage: Stage; wait: string }
export interface RepoStatus {
  github: string;
  state: string;
  running: RunningIssue[];
  queued: IssueRef[];
  blocked: IssueRef[];
  inReview: IssueRef[];
  /** Each issue labelled request, spec, plan or tracking, oldest first (F12.1). Missing in a file written before them. */
  stages?: StageIssue[];
  /** Set when the repo's issues couldn't be listed this poll; its lists are then empty. */
  error?: string;
}
export interface StatusFile { pid: number; startedAt: string; lastPollAt: string | null; repos: RepoStatus[] }
export interface StatusHolder { path: string; pid: number; startedAt: string }

/** A question sub-issue of a request, as the graph shows it. `answered`: it has the answered label. */
export interface CollectedQuestion { repo: string; number: number; open: boolean; answered: boolean }
/**
 * A slice of a tracking request, or an issue row's issue, as the graph shows it. `state`: closed, or from
 * its labels: building (or claimed by this factory) is running, then blocked (not ready again), then
 * in review, else waiting with `wait`. `pr`: its linked PR, read for an open slice and an issue in review
 * (F6.4); null when not read or none.
 */
export interface CollectedWork {
  repo: string; number: number; title: string; createdAt: string | null;
  state: "closed" | "running" | "blocked" | "inReview" | "waiting";
  wait?: string;
  pr: LinkedPr | null;
}
/** An open issue labelled request, spec, plan or tracking, with its wait as `status` prints it. `slices`: a tracking issue's. */
export interface CollectedRequest { number: number; title: string; createdAt: string; stage: Stage; wait: string; questions: CollectedQuestion[]; slices: CollectedWork[] }
/** What repoStatus read for one repo that the graph needs (graph.ts buildState). `issues`: the issue rows (F2.2). */
export interface CollectedRepo { github: string; requests: CollectedRequest[]; issues: CollectedWork[] }

export type Claim = { ok: true; holder: StatusHolder } | { ok: false; pid: number };
export interface CommandOutput { code: number; stdout: string; stderr: string }

export function statusPath(): string {
  return expandHome("~/.shipit/status.json");
}

/** Whether a process with `pid` exists. EPERM means it exists but belongs to another user. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The file's pid, or null when it isn't a status file: 0 and negatives name process groups, never one factory. */
function pidIn(text: string | null): number | null {
  if (text === null) return null;
  try {
    const pid = (JSON.parse(text) as { pid?: unknown }).pid;
    return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

const isCode = (err: unknown, code: string) => (err as NodeJS.ErrnoException).code === code;
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** How long a start waits for another start's stale-file takeover to finish before giving up. */
const TAKEOVER_WAIT_MS = 2_000;

/**
 * Claims the status file for this process, or reports the live factory holding it.
 * The file appears whole and only if absent (a hard link of a finished temp file), so of two
 * starts racing, one wins. A file whose pid is dead (or that isn't a status file) is stale; it is
 * removed only under `<path>.takeover`, made exclusively and checked again inside, so two starts
 * can't each remove what the other just claimed.
 */
export function claimStatus(path: string, opts: { pid?: number; now?: Date; alive?: (pid: number) => boolean } = {}): Claim {
  const { pid = process.pid, now = new Date(), alive = isAlive } = opts;
  mkdirSync(dirname(path), { recursive: true });
  const holder: StatusHolder = { path, pid, startedAt: now.toISOString() };
  const mine = `${path}.${pid}.claim`;
  const takeover = `${path}.takeover`;
  writeFileSync(mine, JSON.stringify({ pid, startedAt: holder.startedAt, lastPollAt: null, repos: [] } satisfies StatusFile), { mode: 0o600 });
  try {
    const giveUpAt = Date.now() + TAKEOVER_WAIT_MS;
    for (;;) {
      try {
        linkSync(mine, path);
        return { ok: true, holder };
      } catch (err) {
        if (!isCode(err, "EEXIST")) throw err;
      }
      const seen = readOrNull(path);
      if (seen === null) continue; // gone since the link: try the link again
      const other = pidIn(seen);
      if (other !== null && alive(other)) return { ok: false, pid: other };
      try {
        writeFileSync(takeover, String(pid), { flag: "wx" });
      } catch (err) {
        if (!isCode(err, "EEXIST")) throw err;
        if (Date.now() > giveUpAt) throw new Error(`can't claim ${path}: ${takeover} is in the way; delete it if no other shipit-factory is starting`);
        sleepSync(10);
        continue;
      }
      try {
        // Checked again under the takeover lock. Only a file that is there and stale is removed:
        // nobody else removes it, and no new claim can land while it is there. A missing file
        // is left alone, since another start's claim can land in it at any moment.
        const text = readOrNull(path);
        const holderPid = pidIn(text);
        if (text !== null && (holderPid === null || !alive(holderPid))) rmSync(path, { force: true });
      } finally {
        unlinkSync(takeover);
      }
    }
  } finally {
    rmSync(mine, { force: true });
  }
}

/** Removes the status file when the factory stops, unless another factory has since taken it over. */
export function releaseStatus(holder: StatusHolder): void {
  if (pidIn(readOrNull(holder.path)) === holder.pid) rmSync(holder.path, { force: true });
}

const holders = new WeakMap<Factory, StatusHolder>();
/** Each factory's graph state from its last poll (F6.1). */
const states = new WeakMap<Factory, State>();
/** When each run was first seen by a poll: the factory's runs carry no start time. */
const runStarts = new WeakMap<Run, string>();

/** Makes `writeStatus` write `f`'s status to the holder's file; without it the step does nothing. */
export function attachStatus(f: Factory, holder: StatusHolder): void {
  holders.set(f, holder);
}

/** One repo's issues, by label, and what the graph needs from them. Queued order is the queue's own: oldest first. */
async function repoStatus(f: Factory, repo: RepoConfig, now: string): Promise<{ status: RepoStatus; collected: CollectedRepo }> {
  const { ready, blocked, building, inReview } = f.config.labels;
  const state = lastState(f, repo.github) ?? "not checked yet";
  const listed = new Map<number, Issue>();
  // Sub-issue lists waitOf read, by parent: the graph reuses them instead of listing again (F6.4).
  const subsRead = new Map<number, SubIssue[]>();
  const github: GitHub = {
    ...f.github,
    async issuesWithLabel(r, label, s) {
      const issues = await f.github.issuesWithLabel(r, label, s);
      for (const i of issues) listed.set(i.number, i);
      return issues;
    },
    async subIssues(r, parent) {
      const subs = await f.github.subIssues(r, parent);
      if (r === repo.github) subsRead.set(parent, subs);
      return subs;
    },
  };
  const titleOf = (n: number) => listed.get(n)?.title ?? "";
  const list = async (label: string) =>
    (await github.issuesWithLabel(repo.github, label)).map((i): IssueRef => ({ number: i.number, title: i.title }));
  const collected: CollectedRepo = { github: repo.github, requests: [], issues: [] };
  try {
    const mine = [...f.claimed, ...f.active].filter((c) => c.repo === repo.github).map((c) => c.issue);
    const one: Factory = { ...f, github, config: { ...f.config, repos: [repo] } };
    const queued = (await oldestFirst(one, ready))
      .filter((w) => !mine.includes(w.issue))
      .map((w): IssueRef => ({ number: w.issue, title: titleOf(w.issue) }));
    const { request, spec, plan, tracking } = f.config.labels;
    const stages: StageIssue[] = [];
    for (const w of await oldestFirst(one, request, spec, plan, tracking)) {
      const stage = stageOf(w.labels, f.config)!;
      // One feature whose sub-issues can't be read doesn't hide the rest of the repo.
      let unreadable = false;
      const wait = await waitOf(one, repo.github, w.issue, stage, w.labels, mine).catch((err: Error) => {
        unreadable = true;
        return `can't tell: ${err.message.split("\n")[0]}`;
      });
      stages.push({ number: w.issue, title: titleOf(w.issue), stage, wait });
      // F6.4: one sub-issue list for a request whose waitOf returned before reading its questions.
      const subs = subsRead.get(w.issue) ?? (unreadable ? [] : await github.subIssues(repo.github, w.issue).catch(() => []));
      collected.requests.push({
        number: w.issue, title: titleOf(w.issue), createdAt: listed.get(w.issue)?.createdAt ?? "", stage, wait,
        questions: subs.filter((s) => s.labels.includes(f.config.labels.question)).map((s) => ({
          repo: s.repo || repo.github, number: s.number, open: s.state === "OPEN", answered: s.labels.includes(f.config.labels.answered),
        })),
        // F2.1a: a tracking request's slices, from the list waitOf already read.
        slices: stage === "tracking" ? subs.filter((s) => !s.labels.includes(f.config.labels.question)).map((s) => {
          const where = s.repo || repo.github;
          return workOf(f, where, s.number, s.title ?? "", s.createdAt ?? null, s.state === "OPEN", s.labels, s.body);
        }) : [],
      });
    }
    const runs = f.active.filter((a) => a.repo === repo.github);
    const labelled = await list(building);
    noteLabelled(f, repo.github, "building", labelled.length > 0); // part 3, F5.5: Settings can't move this repo
    const running = [...labelled, ...runs.filter((a) => !labelled.some((i) => i.number === a.issue)).map((a) => ({ number: a.issue, title: titleOf(a.issue) }))]
      .map((i): RunningIssue => {
        const run = runs.find((a) => a.issue === i.number)?.run;
        if (!run) return { ...i, startedAt: null, logFile: null };
        if (!runStarts.has(run)) runStarts.set(run, now);
        return { ...i, startedAt: runStarts.get(run)!, logFile: run.logFile };
      });
    // Blocked and ready again is waiting for a retry: it shows as queued only.
    const blockedOnly = (await list(blocked)).filter((i) => !queued.some((q) => q.number === i.number));
    const inReviewList = await list(inReview);
    // F2.2: every other open issue the lists above read with ready, building, blocked or in review.
    // A slice among them is dropped in writeStatus, once every repo's slices are known.
    const requests = new Set(stages.map((i) => i.number));
    collected.issues = [...listed.values()]
      .filter((i) => !requests.has(i.number) && [ready, building, blocked, inReview].some((l) => i.labels.includes(l)))
      .map((i) => workOf(f, repo.github, i.number, i.title, i.createdAt, true, i.labels, i.body));
    return { status: { github: repo.github, state, running, queued, blocked: blockedOnly, inReview: inReviewList, stages }, collected };
  } catch (err) {
    return {
      status: { github: repo.github, state, running: [], queued: [], blocked: [], inReview: [], error: (err as Error).message.split("\n")[0]! },
      collected: { github: repo.github, requests: [], issues: [] },
    };
  }
}

/**
 * A slice's or issue row's state from its labels (CollectedWork). A waiting one's wait: a free slot
 * once it's ready; else the blockers its body names (unblock.ts readies it once they close), or the
 * ready label itself.
 */
export function workOf(f: Factory, repo: string, number: number, title: string, createdAt: string | null, open: boolean, labels: string[], body: string): CollectedWork {
  const { ready, blocked, building, inReview } = f.config.labels;
  const base = { repo, number, title, createdAt, pr: null };
  if (!open) return { ...base, state: "closed" };
  const mine = [...f.claimed, ...f.active].some((c) => c.repo === repo && c.issue === number);
  if (mine || labels.includes(building)) return { ...base, state: "running" };
  if (labels.includes(blocked) && !labels.includes(ready)) return { ...base, state: "blocked" };
  if (labels.includes(inReview)) return { ...base, state: "inReview" };
  if (labels.includes(ready)) return { ...base, state: "waiting", wait: "waits for a free slot" };
  const blockers = blockersOf(body).map((b) => `${b.repo ?? ""}#${b.number}`);
  return { ...base, state: "waiting", wait: blockers.length ? `waits for blockers ${blockers.join(", ")}` : "waits for the ready label" };
}

/**
 * F6.4: drops from each repo's issue rows the slices of any repo's tracking request, then reads the
 * linked PR of each open slice and each issue row in review, once each. A read that fails leaves it null.
 */
async function linkPrs(f: Factory, collected: CollectedRepo[]): Promise<void> {
  const key = (w: CollectedWork) => `${w.repo}#${w.number}`;
  const slices = collected.flatMap((c) => c.requests.flatMap((r) => r.slices));
  const isSlice = new Set(slices.map(key));
  for (const c of collected) c.issues = c.issues.filter((w) => !isSlice.has(key(w)));
  const read = new Map<string, Promise<LinkedPr | null>>();
  const prOf = (w: CollectedWork) => {
    if (!read.has(key(w))) read.set(key(w), f.github.linkedPr(w.repo, w.number).catch(() => null));
    return read.get(key(w))!;
  };
  for (const w of [...slices.filter((s) => s.state !== "closed"), ...collected.flatMap((c) => c.issues.filter((i) => i.state === "inReview"))]) {
    w.pr = await prOf(w);
  }
}

const nums = (ns: number[]) => ns.map((n) => `#${n}`).join(", ");

/**
 * F12.1: the stage's issue's wait, as printed. Running, conflicting, blocked and awaiting approval
 * come from the labels the list already read. A tracking feature costs one sub-issue list; any other
 * stage costs one, plus one events read per closed question with answered (`questionsOf`'s trust check),
 * and one for the gate label of a document awaiting approval (`trusted`). Exported for the graph's `wait` (part 3).
 */
export async function waitOf(f: Factory, repo: string, issue: number, stage: Stage, labels: string[], mine: number[]): Promise<string> {
  const { building, blocked, awaitingApproval, approved, changesRequested, question } = f.config.labels;
  if (labels.includes(building) || mine.includes(issue)) return "running";
  // Rule 4: the queue never claims it, and has commented which labels to remove.
  const conflict = conflicting(labels, f.config);
  if (conflict.length) return `conflicting labels ${conflict.join(", ")}: remove all but one`;
  if (labels.includes(blocked)) return "blocked";
  if (stage === "tracking") {
    const slices = (await f.github.subIssues(repo, issue)).filter((s) => !s.labels.includes(question));
    if (!slices.length) return "waits for slices: none yet";
    const open = slices.filter((s) => s.state === "OPEN").map((s) => s.number).sort((a, b) => a - b);
    return `waits for slices ${open.length ? `${nums(open)} ` : ""}(${slices.length - open.length} of ${slices.length} closed)`;
  }
  // Rules 2 and 5: a gate a collaborator set (F9) makes it runnable again (changes requested: a revise;
  // a plan's approval: tracking; a spec's approval moves it to plan first), so it waits for a slot like
  // any other. With no gate, or one from a user without write access, the document waits for the owner.
  if (labels.includes(awaitingApproval)) {
    // An untrusted change request counts as absent (F9.1), as for the claim (gates.ts trustedGate).
    const set = async (gate: string) => labels.includes(gate) && (await trusted(f.github, repo, issue, gate));
    if (!(await set(changesRequested)) && !(await set(approved))) return `waits for your approval (${stage})`;
  }
  const q = await questionsOf(f.github, repo, issue, f.config.labels);
  const holding = [...q.open, ...q.unanswered].sort((a, b) => a - b);
  return holding.length ? `waits for questions ${nums(holding)}` : "waits for a free slot";
}

/** The graph state the last poll built, held in memory for the UI (F6.1); null before the first poll. */
export function currentState(f: Factory): State | null {
  return states.get(f) ?? null;
}

/** F3.10: marks `issue`'s nodes pending after a UI action, until the next poll builds the state again. */
export function markPending(f: Factory, repo: string, issue: number, action: string): void {
  const state = states.get(f);
  if (state) states.set(f, withPending(state, repo, issue, action));
}

/** A poll step: writes the status file, whole, by renaming a finished temp file over it, and builds the graph state from the same reads. */
export async function writeStatus(f: Factory): Promise<void> {
  const holder = holders.get(f);
  if (!holder) return;
  try {
    const now = new Date();
    const repos: RepoStatus[] = [];
    const collected: CollectedRepo[] = [];
    for (const repo of f.config.repos) {
      const read = await repoStatus(f, repo, now.toISOString());
      repos.push(read.status);
      collected.push(read.collected);
    }
    await linkPrs(f, collected);
    states.set(f, buildState(collected, states.get(f) ?? null, now));
    const file: StatusFile = { pid: holder.pid, startedAt: holder.startedAt, lastPollAt: now.toISOString(), repos };
    const temp = `${holder.path}.${holder.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(file)}\n`, { mode: 0o600 });
    renameSync(temp, holder.path);
  } catch (err) {
    f.warn(`status not written: ${(err as Error).message}`);
  }
}

/** 90 → "1m 30s"; 3690 → "1h 1m 30s". */
function elapsed(fromIso: string, now: Date): string {
  const total = Math.max(0, Math.floor((now.getTime() - Date.parse(fromIso)) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h}h ${m}m ${s}s`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

function section(name: string, items: string[]): string[] {
  return items.length ? [`  ${name}:`, ...items.map((i) => `    ${i}`)] : [`  ${name}: none`];
}

export function renderStatus(s: StatusFile, now: Date): string {
  const poll = s.lastPollAt === null ? "no poll yet" : `last poll ${elapsed(s.lastPollAt, now)} ago`;
  const lines = [`shipit-factory running (pid ${s.pid}) since ${s.startedAt}; ${poll}`];
  for (const r of s.repos) {
    lines.push(
      "",
      `${r.github}  ${r.state}`,
      ...(r.error === undefined ? [] : [`  can't list issues: ${r.error}`]),
      ...section("Running", r.running.map((i) =>
        i.startedAt === null ? `#${i.number} ${i.title} (not started)` : `#${i.number} ${i.title} (${elapsed(i.startedAt, now)}), log ${i.logFile}`)),
      ...section("Queued", r.queued.map((i) => `#${i.number} ${i.title}`)),
      ...section("Blocked", r.blocked.map((i) => `#${i.number} ${i.title}`)),
      ...section("In review", r.inReview.map((i) => `#${i.number} ${i.title}`)),
      ...section("Stages", (r.stages ?? []).map((i) =>
        `#${i.number} ${i.title} (${i.stage}): ${i.wait}`)),
    );
  }
  return `${lines.join("\n")}\n`;
}

/** `shipit-factory status`: the running factory's status, or that none is running (exit 1). */
export function statusCommand(path: string, now: Date, alive: (pid: number) => boolean = isAlive): CommandOutput {
  const text = readOrNull(path);
  const pid = pidIn(text);
  if (text === null || pid === null || !alive(pid)) {
    return { code: 1, stdout: "", stderr: "shipit-factory isn't running\n" };
  }
  const file = JSON.parse(text) as StatusFile;
  if (!Array.isArray(file.repos)) return { code: 1, stdout: "", stderr: "shipit-factory isn't running\n" };
  return { code: 0, stdout: renderStatus(file, now), stderr: "" };
}
