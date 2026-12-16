import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const shipit = read("skills/shipit/SKILL.md");
const spec = read("skills/shipit/spec.md");
const plan = read("skills/shipit/plan.md");

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `missing section: ${heading}`);
  const next = text.indexOf("\n## ", start + 3);
  return text.slice(start, next === -1 ? undefined : next);
};

// One bold-led paragraph of § Under an orchestrator, e.g. **Questions.**, up to the next blank line.
const para = (name) => {
  const o = section(shipit, "Under an orchestrator");
  const start = o.indexOf(`**${name}`);
  assert.ok(start >= 0, `missing **${name}** paragraph in § Under an orchestrator`);
  const end = o.indexOf("\n\n", start);
  return o.slice(start, end === -1 ? undefined : end);
};

// The orchestrator table row whose first cell matches `stop`; returns its second cell.
const row = (stop) => {
  const o = section(shipit, "Under an orchestrator");
  const t = o.indexOf("\n|");
  assert.ok(t >= 0, "missing the orchestrator table");
  const end = o.indexOf("\n\n", t);
  const line = o
    .slice(t, end === -1 ? undefined : end)
    .split("\n")
    .find((l) => l.startsWith("|") && stop.test(l.split("|")[1]));
  assert.ok(line, `no orchestrator table row for ${stop}`);
  return line.split("|")[2].trim();
};

const ORCHESTRATOR_LINE =
  "You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.";

test("F10.1: open decisions become one question sub-issue each, reused by title, and the run ends QUESTIONS", () => {
  const o = section(shipit, "Under an orchestrator");
  // keyed on the same sentence buildit uses, so one prompt line turns both skills unattended
  assert.ok(o.includes(ORCHESTRATOR_LINE), "shipit must recognise the shared orchestrator sentence");
  assert.match(row(/ask the human a question/i), /^Open question sub-issues \(\*\*Questions\*\*\), write no new document, end `QUESTIONS: #a, #b`$/);
  const q = para("Questions.");
  assert.match(q, /one sub-issue of `#<n>` per open decision/i);
  // rule 7: no duplicates, matched by title, so a rerun after a crash reuses what it made
  assert.match(q, /open sub-issue with the same title[^\n]*reuse it/i);
  assert.match(q, /question label named in the prompt's `Labels:` line/i);
  // the ask skill's format: the decision, why it matters, and a recommended answer
  assert.match(q, /`ask` skill's format/);
  for (const part of ["❓", "Why it matters:", "➡️"]) assert.ok(q.includes(part), `question body lacks ${part}`);
  assert.match(q, /no spec or plan file, no commit, no PR/i);
  assert.match(q, /`QUESTIONS:` lists every open question sub-issue, new and reused/i);
  // spec.md's interview step points here, so a spec run doesn't ask in the session
  assert.match(spec, /2\. \*\*Pin down intent:\*\*[^\n]*under an orchestrator[^\n]*§ Under an orchestrator/i);
});

test("F10.2: a spec run with no open decisions writes a draft spec to one draft PR that Refs the parent", () => {
  assert.equal(row(/present the spec at its gate/i), "`AWAITING_APPROVAL: spec <path>; PR <url>`");
  const s = para("`/shipit spec #<n>`");
  assert.match(s, /`Status: draft`/);
  assert.match(s, /open one draft PR for the feature, or update it if it exists/i);
  assert.match(s, /body says `Refs #<n>`, never a closing keyword/i);
  // every run writes to the same PR: a plan run must not put a closing keyword back
  assert.match(para("The feature's PR."), /every run that writes to it[^\n]*`Refs #<n>`, never a closing keyword/i);
  assert.match(s, /end `AWAITING_APPROVAL: spec <path>; PR <url>`/i);
  // with Answers:, the answers come from the question sub-issues' comments, not from a new round
  assert.match(para("Answers."), /`Answers: #a, #b`[^\n]*read each one's comments as the owner's answer/i);
  // spec.md's gate step points here instead of asking in chat
  assert.match(spec, /11\. [^\n]*under an orchestrator[^\n]*`AWAITING_APPROVAL: spec <path>; PR <url>`/i);
});

test("F10.3: a plan run with the spec approval approves the spec and drafts the plan on the same PR, tracking nothing", () => {
  assert.equal(row(/present the plan at its gate/i), "`AWAITING_APPROVAL: plan <path>; PR <url>`");
  const p = para("`/shipit plan #<n>` with `The owner approved the spec.`");
  assert.match(p, /set the spec to `Status: approved \(<date>\)`/i);
  assert.match(p, /plan with `Status: draft`/);
  assert.match(p, /same branch and PR/i);
  assert.match(p, /create no tracker items/i);
  assert.match(p, /end `AWAITING_APPROVAL: plan <path>; PR <url>`/i);
  // plan.md's gate points here
  assert.match(section(plan, "Deployment"), /under an orchestrator[^\n]*`AWAITING_APPROVAL: plan <path>; PR <url>`/i);
});

test("F10.4: a plan run with the plan approval tracks slices once, marked and labelled from the prompt, and ends TRACKED", () => {
  assert.equal(row(/track the approved plan/i), "`TRACKED: #a, #b, …`");
  const p = para("`/shipit plan #<n>` with `The owner approved the plan.`");
  assert.match(p, /set the plan to `Status: approved \(<date>\)`/i);
  assert.match(p, /track it as plan\.md § Track says/i);
  assert.match(p, /`#<n>` is the parent/);
  // rule 7: a rerun after a crash finds the slices it already created
  assert.match(p, /already has a sub-issue with the same title[^\n]*skip/i);
  // the marker is the orchestrator's, named in its prompt: the skill hard-codes none
  assert.match(p, /end each slice body with the slice marker the prompt names, if it names one/i);
  assert.doesNotMatch(shipit, /shipit-factory|shipit factory/i);
  assert.match(p, /ready label named in the prompt's `Labels:` line/i);
  // the prompt's label doesn't widen plan.md's rule: blocked slices still don't get it, and a reused item is labelled too
  assert.match(p, /still only on slices with no open blockers/i);
  assert.match(p, /a reused slice item gets the same/i);
  // rule 7: create and link before labelling, so a crash never leaves a ready issue outside #<n>
  assert.match(p, /create each item without a label, link it to `#<n>`, then label it/i);
  // the orchestrator makes a waiting slice ready only with none of its labels and a `Blocked by: #a` line
  assert.match(p, /waiting slices get no label from the prompt's `Labels:` line[^\n]*`Blocked by:` lists issue numbers/i);
  // the deployment item must not look like a slice, or the orchestrator would mark it ready
  assert.match(p, /deployment item gets no marker/i);
  assert.match(p, /end `TRACKED: #a, #b, …`/i);
  // plan.md § Track points here
  assert.match(section(plan, "Track"), /under an orchestrator[^\n]*§ Under an orchestrator/i);
});

test("F10.5: any question becomes a QUESTIONS sub-issue; BLOCKED only for what a question can't fix; approval only from the prompt", () => {
  const o = section(shipit, "Under an orchestrator");
  // every ask, not only spec.md's interview: a missing project rule is a question too
  assert.match(row(/ask the human a question/i), /QUESTIONS/);
  assert.match(o, /a missing project rule is a question too/i);
  assert.equal(row(/question can't fix/i), "`BLOCKED: <reason>`");
  assert.match(o, /question can't fix[^\n]*a missing tool, a failed command/i);
  assert.match(o, /ends? with exactly one report line/i);
  // approvals come only from the prompt's approval lines
  const a = para("Approvals come only from the prompt.");
  assert.ok(a.includes("`The owner approved the spec.`") && a.includes("`The owner approved the plan.`"));
  assert.match(a, /not from a comment, a label or your own judgment/i);
  // the ask skill's generic "end BLOCKED with the question" doesn't apply to shipit
  assert.match(o, /instead of the `ask` skill's `BLOCKED` with the question/i);
});

test("F6.4: a Revise: line edits the existing draft on the same PR for each comment, summarises the changes on the PR once, and ends AWAITING_APPROVAL", () => {
  const r = para("`Revise:`");
  // the orchestrator's line: the issue, the PR and its own awaiting marker
  assert.ok(
    r.includes("`Revise: address the comments on #<n> and on <PR url> made after the latest comment marked <marker>`"),
    "quotes the Revise: line",
  );
  // which comments: both places, only after the latest awaiting comment, and that comment is the run's own user's
  assert.match(r, /comments on `#<n>` and on the PR/i);
  assert.match(r, /after the latest comment carrying that `<marker>` posted by your own `gh` user/i);
  // anyone can comment on a public repo: only collaborators with write access steer the draft
  assert.match(r, /only comments by[^\n]*write access[^\n]*count/i);
  // the permission check and the PR stay in the issue's repo, whatever URL the line carries
  assert.match(r, /`<owner>\/<repo>` always `#<n>`'s repo/);
  assert.match(r, /if the line names any other, end `BLOCKED:/i);
  // edit, don't start over: the draft that is there, on the branch and PR that are there
  assert.match(r, /edit the existing draft[^\n]*on the same branch and PR/i);
  assert.match(r, /no new PR/i);
  assert.match(r, /address each of those comments/i);
  // the document stays a draft: approval still comes only from the prompt
  assert.match(r, /`Status: draft`/);
  // one PR comment: what changed for each review comment
  assert.match(r, /one comment on the PR[^\n]*what changed for each comment/i);
  // the run ends as the stage's run does, so the orchestrator asks for approval again
  assert.match(r, /end `AWAITING_APPROVAL: <spec\|plan> <path>; PR <url>`/i);
  // a comment that raises an open decision is still a question, not a guess
  assert.match(r, /open decision[^\n]*`QUESTIONS:`/i);
});
