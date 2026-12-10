// The UI's writes (part 3, docs/specs/2026-12-10-factory-ui.md § Approach, F3): the labels and
// comments the owner would add by hand, through the factory's gh login. Each action reads the issue
// from GitHub, checks the action still applies, posts any comment (with its marker), changes the
// label, records the label as the factory's own, and marks the node pending until the next poll.
// server.ts has already checked the Host, Origin and token.
import { createHash } from "node:crypto";
import { awaitingRound } from "./gates.ts";
import type { Issue } from "./github.ts";
import type { Factory } from "./poll.ts";
import { conflicting, stageOf, type Stage } from "./stages.ts";
import { markPending, waitOf, workOf } from "./status.ts";
import { noteOwnLabel } from "./trust.ts";

export type Action = "approve" | "requestChanges" | "answer" | "retry";
const ACTIONS: readonly unknown[] = ["approve", "requestChanges", "answer", "retry"] satisfies Action[];

export type ActionReply =
  | { status: 204 }
  | { status: 400; body: { error: string } }
  | { status: 409; body: { stage: Stage | null; wait: string; error?: string } }
  | { status: 502; body: { error: string } };

/** GitHub's comment limit is 65,536 characters; the marker and blank line need room. */
const MAX_TEXT = 60_000;

/** F3.8: ends each comment the UI posts, so a resend finds it and doesn't post twice. */
export function uiMarker(action: "requestChanges" | "answer", text: string): string {
  return `<!-- shipit-factory:ui ${action} ${createHash("sha256").update(text).digest("hex").slice(0, 12)} -->`;
}

const bad = (error: string): ActionReply => ({ status: 400, body: { error } });

type Parsed = { repo: string; issue: number; action: Action; text: string };

/** The body as an action on a configured repo, or why not (400). Nothing is read from GitHub yet. */
function parse(f: Factory, body: unknown): Parsed | ActionReply {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return bad("body must be a JSON object");
  const { repo, issue, action, text } = body as Record<string, unknown>;
  if (typeof repo !== "string" || !f.config.repos.some((r) => r.github === repo)) return bad("repo must be one of the repos in shipit.yml");
  if (typeof issue !== "number" || !Number.isSafeInteger(issue) || issue < 1) return bad("issue must be an issue number");
  if (!ACTIONS.includes(action)) return bad("action must be approve, requestChanges, answer or retry");
  if (text !== undefined && typeof text !== "string") return bad("text must be a string");
  if (action === "requestChanges" || action === "answer") {
    // F3.6: nothing to post is nothing to ask for, or to answer with.
    if (text === undefined || text.trim() === "") return bad(action === "answer" ? "text: give your answer" : "text: say what to change");
    if (text.length > MAX_TEXT) return bad(`text must be at most ${MAX_TEXT} characters`);
  }
  return { repo, issue, action: action as Action, text: text ?? "" };
}

/** Actions on one issue take turns, so a double click can't post its comment twice. */
const queues = new Map<string, Promise<unknown>>();

/** POST /api/actions: runs `body` as an action and says how it went (204, 400, 409 or 502). */
export async function act(f: Factory, body: unknown): Promise<ActionReply> {
  const parsed = parse(f, body);
  if ("status" in parsed) return parsed;
  const key = `${parsed.repo}#${parsed.issue}`;
  const turn = (queues.get(key) ?? Promise.resolve()).then(() => run(f, parsed));
  const settled = turn.catch(() => {});
  queues.set(key, settled);
  void settled.then(() => { if (queues.get(key) === settled) queues.delete(key); });
  return turn;
}

/**
 * An open issue with no stage label, as a wait (F3.7): the graph's own text for it (status.ts
 * workOf), so the 409 and the graph can't disagree. A question has none there, so it's said here.
 */
function plainWait(f: Factory, repo: string, now: Issue, busy: boolean): string {
  const { question, answered } = f.config.labels;
  if (!busy && now.labels.includes(question)) return now.labels.includes(answered) ? "answered: closes on the next poll" : "waits for your answer";
  const work = workOf(f, repo, now.number, now.title, now.createdAt, true, now.labels, now.body);
  return work.state === "inReview" ? "in review" : work.state === "waiting" ? work.wait! : work.state;
}

/**
 * Whether `action` still applies to the issue as GitHub has it now: open and not running, and
 * - approve, request changes: a spec or plan awaiting approval, not blocked or conflicting;
 * - answer: a question without answered;
 * - retry: blocked, not conflicting, and (a ready issue or slice) not ready again.
 */
function applies(f: Factory, action: Action, now: Issue & { state: "OPEN" | "CLOSED" }, stage: Stage | null, busy: boolean): boolean {
  const { awaitingApproval, blocked, question, answered, ready } = f.config.labels;
  if (now.state !== "OPEN" || busy) return false;
  const has = (label: string) => now.labels.includes(label);
  const clean = !conflicting(now.labels, f.config).length;
  if (action === "answer") return has(question) && !has(answered);
  if (action === "retry") return has(blocked) && clean && (stage !== null || !has(ready));
  return (stage === "spec" || stage === "plan") && has(awaitingApproval) && !has(blocked) && clean;
}

/**
 * Posts `text` with `marker` on `n`, unless the factory already did (F3.8: a resend after a failed
 * label). Only the factory's own comment counts (anyone can write the marker), and only one at or
 * after `since`, when given.
 */
async function postOnce(f: Factory, repo: string, n: number, text: string, marker: string, since: string | null): Promise<void> {
  const me = (await f.github.viewer()).toLowerCase();
  const posted = (await f.github.comments(repo, n)).some((c) =>
    c.author?.toLowerCase() === me && c.body.includes(marker) && (since === null || c.createdAt === undefined || c.createdAt >= since));
  if (!posted) await f.github.comment(repo, n, `${text}\n\n${marker}`);
}

async function run(f: Factory, { repo, issue, action, text }: Parsed): Promise<ActionReply> {
  const { approved, changesRequested, answered, ready, blocked, building } = f.config.labels;
  // F3.7: the labels as they are on GitHub now, not as the last poll saw them.
  const now = await f.github.issue(repo, issue);
  const stage = stageOf(now.labels, f.config);
  const mine = [...f.claimed, ...f.active].filter((c) => c.repo === repo).map((c) => c.issue);
  const busy = now.labels.includes(building) || mine.includes(issue);
  const stale = async (error?: string): Promise<ActionReply> => {
    const wait = now.state !== "OPEN" ? "closed"
      : stage === null ? plainWait(f, repo, now, busy)
      : await waitOf(f, repo, issue, stage, now.labels, mine).catch((err: Error) => `can't tell: ${err.message.split("\n")[0]}`);
    return { status: 409, body: { stage, wait, ...(error ? { error } : {}) } };
  };
  if (!applies(f, action, now, stage, busy)) return stale();

  // F3.4: retry does what retryHow (blocked.ts) tells a human: a stage keeps its label, so removing
  // blocked retries it; a ready issue or slice lost ready at its claim, so it gets ready again, and
  // the next claim removes blocked.
  const add = action === "approve" ? approved : action === "requestChanges" ? changesRequested : action === "answer" ? answered
    : stage === null ? ready : null;
  const remove = add === null ? [blocked] : [];
  let commented = false;
  if (action === "requestChanges") {
    // F3.2: on the feature's PR, the one the factory's own awaiting comment names (P2-F5.1, as revisePr reads it).
    // Only a comment from this review round counts as posted: the same text in a later round is a new request.
    const round = await awaitingRound(f.github, repo, issue);
    if (round === null) return stale("no PR in the factory's awaiting comment");
    const pr = Number(/\/pull\/(\d+)$/.exec(round.prUrl)![1]);
    await postOnce(f, repo, pr, text, uiMarker(action, text), round.since);
    commented = true;
  } else if (action === "answer") {
    // F3.3: on the question itself, as the owner would answer it, before answered goes on.
    await postOnce(f, repo, issue, text, uiMarker(action, text), null);
    commented = true;
  }
  try {
    await f.github.setLabels(repo, issue, add === null ? [] : [add], remove);
  } catch (err) {
    if (!commented) throw err;
    return { status: 502, body: { error: `Comment posted; label not added: ${(err as Error).message.split("\n")[0]}` } };
  }
  // F3.9: the next poll's checks trust it even before GitHub's events feed shows who added it.
  if (add !== null) noteOwnLabel(f, repo, issue, add);
  f.log(`${repo}#${issue} ${add !== null ? `${add} added` : `${blocked} removed`} from the UI`);
  markPending(f, repo, issue, action);
  return { status: 204 };
}
