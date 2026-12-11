// The UI's read model (part 3, docs/specs/2026-12-10-factory-ui.md § Approach): built in the status
// step, once per poll, from what repoStatus read; GET /api/state answers it from memory.
import { createHash } from "node:crypto";
import type { CollectedRepo, CollectedRequest, CollectedWork } from "./status.ts";
import type { Stage } from "./stages.ts";

export type NodeKind = "request" | "question" | "spec" | "plan" | "slice" | "pr" | "merged" | "issue";
export type NodeState = "done" | "running" | "yourTurn" | "blocked" | "waiting" | "next" | "pending";

export interface GraphNode {
  id: string; kind: NodeKind; label: string; state: NodeState; url: string | null;
  /** The issue an action on this node targets. */
  issue: number | null;
  /** The issue's, for Inbox order. */
  createdAt: string | null;
  /** waitOf's text, for `waiting`. */
  wait?: string;
  /** For a spec or plan in `yourTurn`. */
  doc?: "spec" | "plan";
  /** For `blocked` (F3.4). */
  retry?: "removeBlocked" | "addReady";
  /** The action taken since the last poll (F3.10). */
  pending?: string;
  /** A `slice` node's: its issue's title (requests-sidebar F5.3a). */
  title?: string;
}

export interface GraphRow {
  id: string; repo: string; issue: number; title: string; closed: boolean; closedAt: string | null;
  /** A hash of the row's content: the UI re-renders a row only when it changes. */
  fingerprint: string;
  nodes: GraphNode[];
  edges: [string, string][];
}

/** `repos`: names from config, for the filter. `etag`: a hash of the rest. */
export interface State { etag: string; lastPollAt: string | null; repos: string[]; rows: GraphRow[] }

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const issueUrl = (repo: string, n: number) => `https://github.com/${repo}/issues/${n}`;

/** The repo a node's issue (or PR) lives in, from its GitHub URL; its row's when it has none. */
function nodeRepo(row: GraphRow, n: GraphNode): string {
  return (n.url === null ? undefined : /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/\d+$/.exec(n.url)?.[1]) ?? row.repo;
}

/** The feature lane's stage nodes in column order, and the node after each stage. Tracking's plan is done. */
const DOCS = ["spec", "plan"] as const;
const NEXT: Record<Stage, { kind: NodeKind; label: string }> = {
  request: { kind: "spec", label: "Spec" },
  spec: { kind: "plan", label: "Plan" },
  plan: { kind: "slice", label: "Slices" },
  tracking: { kind: "slice", label: "Slices" },
};
const LABEL: Record<"request" | "spec" | "plan", string> = { request: "Request", spec: "Spec", plan: "Plan" };

/** The stage node's state, from its wait as waitOf prints it. */
function stageState(wait: string): { state: NodeState; wait?: string; retry?: "removeBlocked" } {
  if (wait === "running") return { state: "running" };
  // F3.4, as retryHow (blocked.ts) tells a human: a stage keeps its label when blocked, so removing blocked retries it.
  if (wait === "blocked") return { state: "blocked", retry: "removeBlocked" };
  if (wait.startsWith("waits for your approval")) return { state: "yourTurn" };
  return { state: "waiting", wait };
}

/**
 * F2.1a, F2.2: a slice's or issue row's lane, slice (or issue) → PR → merged, up to one `next` node.
 * Closed, or with a merged PR, all done; in review, its PR waits for the owner; else the issue carries
 * its state and the PR is next. `prUrl`: what the last poll read for this lane, for a slice that has
 * since closed (a closed slice's PR isn't read again, F6.4).
 */
function workLane(id: string, kind: "slice" | "issue", w: CollectedWork, prUrl: string | null): GraphNode[] {
  const own = { issue: w.number, createdAt: w.createdAt };
  const first = { id, kind, label: `${kind === "slice" ? "Slice" : "Issue"} #${w.number}`, url: issueUrl(w.repo, w.number), ...own, ...(kind === "slice" ? { title: w.title } : {}) };
  const url = w.pr?.url ?? (w.state === "closed" ? prUrl : null);
  const pr = (state: NodeState, at: string | null): GraphNode => ({ id: `${id}/pr`, kind: "pr", label: prLabel(at), state, url: at, ...own });
  const merged = (state: NodeState, at: string | null): GraphNode => ({ id: `${id}/merged`, kind: "merged", label: "Merged", state, url: at, ...own });
  if (w.state === "closed" || w.pr?.state === "MERGED") return [{ ...first, state: "done" }, pr("done", url), merged("done", url)];
  if (w.state === "inReview") return [{ ...first, state: "done" }, pr("yourTurn", url), { ...merged("next", null), issue: null, createdAt: null }];
  return [
    // F3.4, as retryHow tells a human: a ready issue or slice lost ready at its claim, so ready again retries it.
    { ...first, state: w.state, ...(w.state === "waiting" && w.wait !== undefined ? { wait: w.wait } : {}), ...(w.state === "blocked" ? { retry: "addReady" as const } : {}) },
    { ...pr("next", null), issue: null, createdAt: null },
  ];
}

/** `PR #42` for a PR's URL; `PR` before there is one. */
function prLabel(url: string | null): string {
  const n = url === null ? undefined : /\/pull\/(\d+)$/.exec(url)?.[1];
  return n === undefined ? "PR" : `PR #${n}`;
}

/** Each consecutive pair of `nodes` as an edge. */
const chain = (nodes: GraphNode[]) => nodes.slice(1).map((n, i): [string, string] => [nodes[i]!.id, n.id]);

function withFingerprint(row: Omit<GraphRow, "fingerprint">): GraphRow {
  return { ...row, fingerprint: hash(row).slice(0, 16) };
}

function withEtag(content: Omit<State, "etag">): State {
  return { etag: hash(content).slice(0, 32), ...content };
}

/** A previous row's node URL, by node id: what the last poll read. */
type Seen = (nodeId: string) => string | null;

/**
 * F2.1: request, then each question, then spec and plan as far as the stage has got, plus one `next`
 * node. The node of the request's stage carries its state; the stage nodes before it are done. Every
 * question sits in the questions column, after the request, whichever stage raised it.
 * F2.1a: a tracking request with slices has, in place of its `next` node, one lane per slice from the
 * plan node, oldest slice first.
 */
function featureRow(repo: string, r: CollectedRequest, seen: Seen): GraphRow {
  const id = `${repo}#${r.number}`;
  const stageNode = (kind: "request" | "spec" | "plan", current: boolean): GraphNode => ({
    id: `${id}/${kind}`, kind, label: LABEL[kind], url: issueUrl(repo, r.number), issue: r.number, createdAt: r.createdAt,
    ...(current ? stageState(r.wait) : { state: "done" as const }),
  });
  /** A spec or plan in `yourTurn` names its document, so the Inbox offers Approve and Request changes (F3.1, F3.2). */
  const docNode = (kind: "spec" | "plan", current: boolean): GraphNode => {
    const node = stageNode(kind, current);
    return node.state === "yourTurn" ? { ...node, doc: kind } : node;
  };
  const questions = [...r.questions].sort((a, b) => a.number - b.number).map((q): GraphNode => ({
    id: `${id}/q${q.number}`, kind: "question", label: `Question #${q.number}`, url: issueUrl(q.repo, q.number), issue: q.number, createdAt: null,
    // An open question with answered waits for the factory to close it (questions.ts closeAnswered).
    ...(!q.open ? { state: "done" as const } : q.answered ? { state: "waiting" as const, wait: "answered: closes on the next poll" } : { state: "yourTurn" as const }),
  }));
  const reached = r.stage === "request" ? [] : r.stage === "spec" ? DOCS.slice(0, 1) : DOCS;
  const feature: GraphNode[] = [stageNode("request", r.stage === "request"), ...questions, ...reached.map((doc) => docNode(doc, doc === r.stage))];
  const slices = r.stage === "tracking" ? [...r.slices].sort(oldestFirst) : [];
  if (!slices.length) {
    const nodes = [...feature, { id: `${id}/next`, ...NEXT[r.stage], state: "next" as const, url: null, issue: null, createdAt: null }];
    return withFingerprint({ id, repo, issue: r.number, title: r.title, closed: false, closedAt: null, nodes, edges: chain(nodes) });
  }
  const plan = feature.at(-1)!;
  const lanes = slices.map((s) => {
    const laneId = `${id}/slice/${s.repo}#${s.number}`;
    return workLane(laneId, "slice", s, seen(`${laneId}/pr`));
  });
  const edges = [...chain(feature), ...lanes.flatMap((lane) => [[plan.id, lane[0]!.id] as [string, string], ...chain(lane)])];
  return withFingerprint({ id, repo, issue: r.number, title: r.title, closed: false, closedAt: null, nodes: [...feature, ...lanes.flat()], edges });
}

/** F2.2: an issue row is one lane, issue → PR → merged. */
function issueRow(w: CollectedWork, seen: Seen): GraphRow {
  const id = `${w.repo}#${w.number}`;
  const nodes = workLane(`${id}/issue`, "issue", w, seen(`${id}/issue/pr`));
  return withFingerprint({ id, repo: w.repo, issue: w.number, title: w.title, closed: false, closedAt: null, nodes, edges: chain(nodes) });
}

/** Oldest first by createdAt (an unknown time last), then by number. */
function oldestFirst(a: { createdAt: string | null; number: number }, b: { createdAt: string | null; number: number }): number {
  const at = (x: string | null) => (x === null || x === "" ? "\uffff" : x);
  return at(a.createdAt) < at(b.createdAt) ? -1 : at(a.createdAt) > at(b.createdAt) ? 1 : a.number - b.number;
}

/**
 * F3.10: the state with `repo`'s nodes for `issue` that wait on the owner (`yourTurn` or `blocked`)
 * marked `pending`, naming `action`, until the next poll's state replaces it. Their rows get a new
 * fingerprint and the state a new etag; every other row is the same object. A node's repo is its
 * URL's: a slice or question may live in another repo than its row's.
 */
export function withPending(state: State, repo: string, issue: number, action: string): State {
  const acted = (row: GraphRow, n: GraphNode) => n.issue === issue && nodeRepo(row, n) === repo && (n.state === "yourTurn" || n.state === "blocked");
  const rows = state.rows.map((row) => {
    if (!row.nodes.some((n) => acted(row, n))) return row;
    const { fingerprint: _, ...rest } = row;
    return withFingerprint({ ...rest, nodes: row.nodes.map((n) => (acted(row, n) ? { ...n, state: "pending" as const, pending: action } : n)) });
  });
  const { etag: _, ...content } = state;
  return withEtag({ ...content, rows });
}

/** The state before the first poll: no rows yet. */
export function emptyState(repos: string[]): State {
  return withEtag({ lastPollAt: null, repos, rows: [] });
}

/**
 * The state from one poll's reads: one row per request and per issue row, oldest first within each
 * repo, in config order. F2.4: a row the poll no longer sees stays from `previous`, marked closed when
 * first missed, in its place, until the factory restarts; it costs no reads.
 */
export function buildState(collected: CollectedRepo[], previous: State | null, now: Date): State {
  const before = new Map((previous?.rows ?? []).flatMap((row) => row.nodes.map((n) => [n.id, n.url] as const)));
  const seen: Seen = (nodeId) => before.get(nodeId) ?? null;
  const repos = collected.map((c) => c.github);
  const open = collected.flatMap((c) => [...c.requests.map((r) => featureRow(c.github, r, seen)), ...c.issues.map((w) => issueRow(w, seen))]);
  const ids = new Set(open.map((r) => r.id));
  // An issue row whose issue is now a slice shows in its parent's lane instead.
  const slices = new Set(collected.flatMap((c) => c.requests.flatMap((r) => r.slices.map((s) => `${s.repo}#${s.number}`))));
  const gone = (previous?.rows ?? []).filter((r) => !ids.has(r.id) && !slices.has(r.id)).map((r) => (r.closed ? r : closeRow(r, now)));
  const place = (r: GraphRow) => ({ repo: repos.indexOf(r.repo) === -1 ? repos.length : repos.indexOf(r.repo), createdAt: r.nodes[0]?.createdAt ?? null, number: r.issue });
  const rows = [...open, ...gone].sort((a, b) => {
    const x = place(a);
    const y = place(b);
    return x.repo - y.repo || oldestFirst(x, y);
  });
  return withEtag({ lastPollAt: now.toISOString(), repos, rows });
}

/**
 * A row first missed by a poll: marked closed, its nodes kept, but nothing on it runs, waits or waits
 * for the owner any more, so it asks nothing of anyone (the Inbox reads yourTurn and blocked nodes).
 */
function closeRow(row: GraphRow, now: Date): GraphRow {
  const { fingerprint: _, ...rest } = row;
  const nodes = row.nodes.map((n): GraphNode => {
    if (n.state === "done" || n.state === "next") return n;
    const { wait: _w, retry: _r, pending: _p, doc: _d, ...node } = n;
    return { ...node, state: "done" };
  });
  return withFingerprint({ ...rest, nodes, closed: true, closedAt: now.toISOString() });
}
