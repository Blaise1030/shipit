// Questions (intake spec § The stages, rules 1, 2 and 7; F3.2, F3.5, F4.1, F4.2). A question is an
// open sub-issue with the question label, and nothing else (rule 1): while a request or spec has one,
// it isn't claimed. The owner answers in a comment and adds answered; the factory closes the question
// once a collaborator added that label (F9), and the stage's next run names every closed question.
import type { GitHub } from "./github.ts";
import type { Factory } from "./poll.ts";
import { mayActOn } from "./trust.ts";

/** Marks the question the factory opens for a request's unclear criteria (F3.2): how a retry finds it. */
export const QUESTION_MARKER = "<!-- shipit-factory:question -->";

/** GitHub refuses an issue body over 65,536 characters; this leaves room for the rest of it. */
const MAX_PROPOSAL_CHARS = 60_000;

/** `issue`'s question sub-issues: the open ones it waits on, and the closed ones that answer it. */
export async function questionsOf(gh: GitHub, repo: string, issue: number, question: string): Promise<{ open: number[]; answered: number[] }> {
  const questions = (await gh.subIssues(repo, issue)).filter((s) => s.labels.includes(question));
  return {
    open: questions.filter((s) => s.state === "OPEN").map((s) => s.number),
    answered: questions.filter((s) => s.state === "CLOSED").map((s) => s.number).sort((a, b) => a - b),
  };
}

/** Whether every issue a QUESTIONS report names is an open question sub-issue of the run's issue. A gh failure throws: the run stays active and the next poll tries again. */
export async function namesOpenQuestions(f: Factory, a: { repo: string; issue: number }, named: number[]): Promise<boolean> {
  const { open } = await questionsOf(f.github, a.repo, a.issue, f.config.labels.question);
  return named.every((n) => open.includes(n));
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

/**
 * F3.2: makes sure `issue` has one open question holding `proposal`, for the owner to confirm or
 * correct. Rule 7: an open sub-issue that already carries the marker (a retry after a crash) is
 * reused, so creating comes before relabelling and a retry never opens a second one.
 */
export async function askCriteria(f: Factory, repo: string, issue: number, proposal: string): Promise<number> {
  const { question, answered } = f.config.labels;
  const existing = (await f.github.subIssues(repo, issue)).find((s) => s.state === "OPEN" && s.labels.includes(question) && s.body.includes(QUESTION_MARKER));
  if (existing !== undefined) return existing.number;
  const text = proposal.length > MAX_PROPOSAL_CHARS ? `${proposal.slice(0, MAX_PROPOSAL_CHARS)}…` : proposal;
  // A fence longer than any backtick run in the text, so the text can't close it.
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  const body = [
    QUESTION_MARKER,
    `#${issue} isn't clear enough to build yet. Its build proposed these acceptance criteria:`,
    `${fence}\n${text}\n${fence}`,
    `Confirm or correct them in a comment, then add the \`${answered}\` label. The factory then builds #${issue} with your answer.`,
  ].join("\n\n");
  const created = await f.github.createIssue(repo, `Confirm the acceptance criteria for #${issue}`, body, [question], issue);
  f.log(`${repo}#${issue} asked: criteria unclear, question #${created.number}`);
  return created.number;
}
