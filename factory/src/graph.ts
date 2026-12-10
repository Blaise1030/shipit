// The UI's read model (part 3, docs/specs/2026-12-10-factory-ui.md § Approach): built in the status
// step, once per poll, from what repoStatus read; GET /api/state answers it from memory.
import { createHash } from "node:crypto";
import type { CollectedRepo, CollectedRequest } from "./status.ts";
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
function stageState(wait: string): { state: NodeState; wait?: string } {
  if (wait === "running") return { state: "running" };
  if (wait === "blocked") return { state: "blocked" };
  if (wait.startsWith("waits for your approval")) return { state: "yourTurn" };
  return { state: "waiting", wait };
}

/**
 * F2.1: request, then each question, then spec and plan as far as the stage has got, plus one `next`
 * node. The node of the request's stage carries its state; the stage nodes before it are done. Every
 * question sits in the questions column, after the request, whichever stage raised it.
 */
function featureRow(repo: string, r: CollectedRequest): GraphRow {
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
  const nodes: GraphNode[] = [
    stageNode("request", r.stage === "request"),
    ...questions,
    ...reached.map((doc) => docNode(doc, doc === r.stage)),
    { id: `${id}/next`, ...NEXT[r.stage], state: "next", url: null, issue: null, createdAt: null },
  ];
  const edges = nodes.slice(1).map((n, i): [string, string] => [nodes[i]!.id, n.id]);
  return withFingerprint({ id, repo, issue: r.number, title: r.title, closed: false, closedAt: null, nodes, edges });
}

function withFingerprint(row: Omit<GraphRow, "fingerprint">): GraphRow {
  return { ...row, fingerprint: hash(row).slice(0, 16) };
}

function withEtag(content: Omit<State, "etag">): State {
  return { etag: hash(content).slice(0, 32), ...content };
}

/**
 * F3.10: the state with `repo`'s nodes for `issue` that wait on the owner (`yourTurn` or `blocked`)
 * marked `pending`, naming `action`, until the next poll's state replaces it. Their rows get a new
 * fingerprint and the state a new etag; every other row is the same object.
 */
export function withPending(state: State, repo: string, issue: number, action: string): State {
  const acted = (n: GraphNode) => n.issue === issue && (n.state === "yourTurn" || n.state === "blocked");
  const rows = state.rows.map((row) => {
    if (row.repo !== repo || !row.nodes.some(acted)) return row;
    const { fingerprint: _, ...rest } = row;
    return withFingerprint({ ...rest, nodes: row.nodes.map((n) => (acted(n) ? { ...n, state: "pending" as const, pending: action } : n)) });
  });
  const { etag: _, ...content } = state;
  return withEtag({ ...content, rows });
}

/** The state before the first poll: no rows yet. */
export function emptyState(repos: string[]): State {
  return withEtag({ lastPollAt: null, repos, rows: [] });
}

/** The state from one poll's reads: one row per request, oldest first within each repo, in config order. */
export function buildState(collected: CollectedRepo[], previous: State | null, now: Date): State {
  void previous; // closed rows stay from the previous state: slice 3
  return withEtag({
    lastPollAt: now.toISOString(),
    repos: collected.map((c) => c.github),
    rows: collected.flatMap((c) => c.requests.map((r) => featureRow(c.github, r))),
  });
}
