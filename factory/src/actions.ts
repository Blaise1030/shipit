// The UI's writes (part 3, docs/specs/2026-12-10-factory-ui.md § Approach, F3): the labels and
// comments the owner would add by hand, through the factory's gh login. Each action reads the issue
// from GitHub, checks the action still applies, posts any comment (with its marker), changes the
// label, records the label as the factory's own, and marks the node pending until the next poll.
// server.ts has already checked the Host, Origin and token.
import { createHash } from "node:crypto";
import { awaitingRound } from "./gates.ts";
import type { Factory } from "./poll.ts";
import { conflicting, stageOf, type Stage } from "./stages.ts";
import { markPending, waitOf } from "./status.ts";
import { noteOwnLabel } from "./trust.ts";

export type Action = "approve" | "requestChanges";

export type ActionReply =
  | { status: 204 }
  | { status: 400; body: { error: string } }
  | { status: 409; body: { stage: Stage | null; wait: string; error?: string } }
  | { status: 502; body: { error: string } };

/** GitHub's comment limit is 65,536 characters; the marker and blank line need room. */
const MAX_TEXT = 60_000;

/** F3.8: ends each comment the UI posts, so a resend finds it and doesn't post twice. */
export function uiMarker(action: Action | "answer", text: string): string {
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
  if (action !== "approve" && action !== "requestChanges") return bad("action must be approve or requestChanges");
  if (text !== undefined && typeof text !== "string") return bad("text must be a string");
  if (action === "requestChanges") {
    // F3.6: nothing to post is nothing to ask for.
    if (text === undefined || text.trim() === "") return bad("text: say what to change");
    if (text.length > MAX_TEXT) return bad(`text must be at most ${MAX_TEXT} characters`);
  }
  return { repo, issue, action, text: text ?? "" };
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

async function run(f: Factory, { repo, issue, action, text }: Parsed): Promise<ActionReply> {
  const { awaitingApproval, approved, changesRequested, building, blocked } = f.config.labels;
  // F3.7: the labels as they are on GitHub now, not as the last poll saw them.
  const now = await f.github.issue(repo, issue);
  const stage = stageOf(now.labels, f.config);
  const mine = [...f.claimed, ...f.active].filter((c) => c.repo === repo).map((c) => c.issue);
  const stale = async (error?: string): Promise<ActionReply> => {
    const wait = now.state !== "OPEN" ? "closed"
      : stage === null ? "not a spec or plan"
      : await waitOf(f, repo, issue, stage, now.labels, mine).catch((err: Error) => `can't tell: ${err.message.split("\n")[0]}`);
    return { status: 409, body: { stage, wait, ...(error ? { error } : {}) } };
  };
  // A spec or plan awaiting the owner: open, awaiting approval, and not running, blocked or conflicting.
  const applies = now.state === "OPEN" && (stage === "spec" || stage === "plan") && now.labels.includes(awaitingApproval)
    && !now.labels.includes(building) && !now.labels.includes(blocked) && !mine.includes(issue) && !conflicting(now.labels, f.config).length;
  if (!applies) return stale();

  const label = action === "approve" ? approved : changesRequested;
  if (action === "requestChanges") {
    // F3.2: on the feature's PR, the one the factory's own awaiting comment names (P2-F5.1, as revisePr reads it).
    const round = await awaitingRound(f.github, repo, issue);
    if (round === null) return stale("no PR in the factory's awaiting comment");
    const pr = Number(/\/pull\/(\d+)$/.exec(round.prUrl)![1]);
    const marker = uiMarker(action, text);
    // F3.8: a resend after a failed label finds its comment and doesn't post it again. Only the
    // factory's own comment counts (anyone can write the marker), and only one from this review round:
    // the same text in a later round is a new request.
    const me = (await f.github.viewer()).toLowerCase();
    const posted = (await f.github.comments(repo, pr)).some((c) =>
      c.author?.toLowerCase() === me && c.body.includes(marker) && (round.since === null || c.createdAt === undefined || c.createdAt >= round.since));
    if (!posted) await f.github.comment(repo, pr, `${text}\n\n${marker}`);
    try {
      await f.github.setLabels(repo, issue, [label], []);
    } catch (err) {
      return { status: 502, body: { error: `Comment posted; label not added: ${(err as Error).message.split("\n")[0]}` } };
    }
  } else {
    await f.github.setLabels(repo, issue, [label], []);
  }
  // F3.9: the next claim and settleGates trust it even before GitHub's events feed shows who added it.
  noteOwnLabel(f, repo, issue, label);
  f.log(`${repo}#${issue} ${action === "approve" ? `${approved} added` : `${changesRequested} added`} from the UI`);
  markPending(f, repo, issue, action);
  return { status: 204 };
}
