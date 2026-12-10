// Questions (intake spec § The stages, rules 1, 2 and 7; F3.2, F3.5, F4.1, F4.2). A question is a
// sub-issue with the question label: while a request or spec has an open one, it isn't claimed. The
// owner answers in a comment and adds answered; the factory closes the question once a collaborator
// added that label (F9), and the stage's next run names every answered question. Anyone with triage
// access can close an issue, so a closed question counts as answered only with a trusted answered
// label; until then it holds its stage like an open one.
import { fenced } from "./blocked.ts";
import type { Labels } from "./config.ts";
import type { GitHub } from "./github.ts";
import type { Factory } from "./poll.ts";
import { mayActOn, trusted } from "./trust.ts";

/** Marks the question the factory opens for a request's unclear criteria (F3.2): how a retry finds it. */
export const QUESTION_MARKER = "<!-- shipit-factory:question -->";

/** GitHub refuses an issue body over 65,536 characters; this leaves room for the rest of it. */
const MAX_PROPOSAL_CHARS = 60_000;

export interface Questions {
  /** Open question sub-issues. */
  open: number[];
  /** Closed ones without answered from a collaborator or the factory: they hold the stage like open ones. */
  unanswered: number[];
  /** Closed ones a collaborator (or the factory) marked answered: the run's `Answers:` line. */
  answered: number[];
}

/** `issue`'s question sub-issues. Reads who added answered on each closed one (trust.ts); a gh failure throws. */
export async function questionsOf(gh: GitHub, repo: string, issue: number, labels: Pick<Labels, "question" | "answered">): Promise<Questions> {
  const out: Questions = { open: [], unanswered: [], answered: [] };
  const subs = (await gh.subIssues(repo, issue)).filter((s) => s.labels.includes(labels.question)).sort((a, b) => a.number - b.number);
  for (const s of subs) {
    if (s.state === "OPEN") out.open.push(s.number);
    else if (s.labels.includes(labels.answered) && (await trusted(gh, repo, s.number, labels.answered))) out.answered.push(s.number);
    else out.unanswered.push(s.number);
  }
  return out;
}

/**
 * The issues a QUESTIONS report names that aren't question sub-issues of the run's issue, open or
 * closed (an owner may answer one before the run ends). A gh failure throws: the run stays active.
 */
export async function notQuestionsOf(f: Factory, a: { repo: string; issue: number }, named: number[]): Promise<number[]> {
  const { question } = f.config.labels;
  const questions = new Set((await f.github.subIssues(a.repo, a.issue)).filter((s) => s.labels.includes(question)).map((s) => s.number));
  return named.filter((n) => !questions.has(n));
}

/**
 * F4.1: closes each open question a collaborator (or the factory) marked answered. One the factory
 * may not act on gets the untrusted-label comment once (trust.ts) and stays open; one GitHub can't
 * answer for is tried again next poll. A failure only warns, so one question can't stop the poll.
 */
export async function closeAnswered(f: Factory): Promise<void> {
  const { question, answered } = f.config.labels;
  for (const repo of f.config.repos) {
    let waiting;
    try {
      waiting = (await f.github.issuesWithLabel(repo.github, answered)).filter((i) => i.labels.includes(question));
    } catch (err) {
      f.warn(`${repo.github}: couldn't list answered questions, retrying next poll: ${(err as Error).message}`);
      continue;
    }
    for (const q of waiting) {
      if ((await mayActOn(f, repo.github, q.number, answered)) !== "yes") continue;
      try {
        await f.github.closeIssue(repo.github, q.number);
        f.log(`${repo.github}#${q.number} answered: closed`);
      } catch (err) {
        f.warn(`${repo.github}#${q.number} couldn't be closed, retrying next poll: ${(err as Error).message}`);
      }
    }
  }
}

/** Marks which issue a factory question is for, so a question whose sub-issue link failed can be found. */
const questionFor = (issue: number) => `<!-- shipit-factory:question-for #${issue} -->`;

/**
 * F3.2: makes sure `issue` has one open question holding `proposal`, for the owner to confirm or
 * correct. Rule 7: an open marked sub-issue (a retry after a crash) is reused, so creating comes
 * before relabelling and a retry never opens a second one. One the factory created but couldn't link
 * (the link is a second call) is found by its markers and linked now; only the factory's own counts,
 * so nobody can plant a question for it to adopt.
 */
export async function askCriteria(f: Factory, repo: string, issue: number, proposal: string): Promise<number> {
  const { question, answered } = f.config.labels;
  const existing = (await f.github.subIssues(repo, issue)).find((s) => s.state === "OPEN" && s.labels.includes(question) && s.body.includes(QUESTION_MARKER));
  if (existing !== undefined) return existing.number;
  const me = (await f.github.viewer()).toLowerCase();
  const orphan = (await f.github.issuesWithLabel(repo, question))
    .find((i) => i.body.includes(questionFor(issue)) && i.author?.toLowerCase() === me);
  if (orphan !== undefined) {
    await f.github.addSubIssue(repo, issue, orphan.number);
    return orphan.number;
  }
  const text = proposal.length > MAX_PROPOSAL_CHARS ? `${proposal.slice(0, MAX_PROPOSAL_CHARS)}…` : proposal;
  const body = [
    `${QUESTION_MARKER}\n${questionFor(issue)}`,
    `#${issue} isn't clear enough to build yet. Its build proposed these acceptance criteria:`,
    fenced(text),
    `Confirm or correct them in a comment, then add the \`${answered}\` label. The factory then builds #${issue} with your answer.`,
  ].join("\n\n");
  const created = await f.github.createIssue(repo, `Confirm the acceptance criteria for #${issue}`, body, [question], issue);
  f.log(`${repo}#${issue} asked: criteria unclear, question #${created.number}`);
  return created.number;
}
