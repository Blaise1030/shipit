import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const buildkit = readFileSync(join(root, "skills/buildkit/SKILL.md"), "utf8");

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `missing section: ${heading}`);
  const next = text.indexOf("\n## ", start + 3);
  return text.slice(start, next === -1 ? undefined : next);
};

// The block in § Before building that starts at **Under an orchestrator.**
const orchestrator = () => {
  const before = section(buildkit, "Before building");
  const start = before.indexOf("**Under an orchestrator.**");
  assert.ok(start >= 0, "missing **Under an orchestrator.** block in § Before building");
  const block = before.slice(start);
  // stop at the end of the orchestrator table, so a later table can't satisfy row()
  const table = block.indexOf("\n|");
  assert.ok(table >= 0, "missing the orchestrator table");
  const end = block.indexOf("\n\n", table);
  return { block, table: block.slice(table, end === -1 ? undefined : end) };
};

// The table row whose first cell matches `stop`, so each wording is tied to the stop it replaces.
const row = (stop) => {
  const line = orchestrator()
    .table.split("\n")
    .find((l) => l.startsWith("|") && stop.test(l.split("|")[1]));
  assert.ok(line, `no orchestrator table row for ${stop}`);
  return line.split("|")[2].trim();
};

const ORCHESTRATOR_LINE =
  "You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.";

test("F7.1: too big under an orchestrator ends BLOCKED with the outcomes and /shipkit, no code", () => {
  const o = orchestrator().block;
  // any orchestrator, recognised by its line, not only /shipkit
  assert.ok(o.includes(ORCHESTRATOR_LINE), "the orchestrator line is how buildkit knows it's unattended");
  assert.match(o, /no stop waits for a human/i);
  assert.equal(row(/too big/i), "`BLOCKED: too big, <n> outcomes (<list>); run /shipkit #<n>`");
  assert.match(o, /if check 1 or 2 ends `BLOCKED`, write no code/i);
  // the table's `<n>` outcomes and `#<n>` are different numbers
  assert.match(o, /`#<n>` is the item's number, not the outcome count/);
  // the size check's other three reasons get a parseable form too, not free text
  assert.match(o, /any other reason to stop[^\n]*`BLOCKED: too big, <reason>; run \/shipkit #<n>`/i);
});

test("F7.2: unclear criteria under an orchestrator end BLOCKED with proposed Given/When/Then", () => {
  assert.equal(row(/criteria/i), "`BLOCKED: criteria unclear; proposed: <Given/When/Then…>`");
  assert.match(orchestrator().block, /if check 1 or 2 ends `BLOCKED`, write no code/i);
  // the old /shipkit-only "end with BLOCKED and the question" wording is replaced, not kept beside it
  assert.doesNotMatch(buildkit, /end with `BLOCKED` and the question/);
});

test("F7.3: a missing project rule under an orchestrator ends BLOCKED naming the rule", () => {
  assert.equal(row(/missing project rule/i), "`BLOCKED: missing rule <name>`");
  // § Project rules, where the missing-rule stop lives, points to the orchestrated ending
  const rules = section(buildkit, "Project rules");
  assert.match(rules, /under an orchestrator, end `BLOCKED: missing rule <name>`/i);
  // no SDLC doc at all is the same stop, with the rule named
  assert.match(rules, /under an orchestrator, end `BLOCKED: missing rule SDLC conventions doc; run \/shipkit init`/i);
  // § Report's generic BLOCKED line points to these specific forms
  assert.match(section(buildkit, "Report"), /orchestrator table in § Before building/i);
});

test("F7.4: a /shipkit slice still prints the shipkit size line; other orchestrators get the full check", () => {
  const o = orchestrator().block;
  assert.match(o, /`\/shipkit` slice[^\n]*print `Size check: shipkit slice → OK, one PR`/);
  // buildkit tells a /shipkit slice apart by a signal only shipkit's slice prompt sends
  const signal = "You are building one slice of";
  assert.match(o, new RegExp("`/shipkit` slice \\(its prompt contains `" + signal + "`\\)"));
  assert.match(readFileSync(join(root, "skills/shipkit/templates/slice-prompt.md"), "utf8"), new RegExp("```\\n" + signal));
  assert.match(o, /any other orchestrator's item gets the full size check/i);
});

test("F4.3: with `Answers: #a`, the criteria confirmed or corrected in #a's comments are the confirmed criteria", () => {
  const block = orchestrator().block;
  // the rule is its own paragraph in the orchestrator block, so each phrase below belongs to it, not to a later rule
  const start = block.indexOf("**Answers.**");
  assert.ok(start >= 0, "missing **Answers.** paragraph in the orchestrator block");
  const end = block.indexOf("\n\n", start);
  const o = block.slice(start, end === -1 ? undefined : end);
  // the factory's rerun line, in the form it sends (spec F4.2: `Answers: #a, #b`), is what turns the rule on
  assert.match(o, /^\*\*Answers\.\*\* When the prompt has a line like `Answers: #a, #b`/);
  // the answers live in those question sub-issues, and only there: the body holds the proposal, the comments the answers
  assert.match(o, /read the body and comments of each sub-issue it names, and only those/i);
  assert.match(o, /a bare confirmation confirms the proposal in the body/i);
  // a comment steers what gets built, so only people who can write to the repo count (spec F9's trust rule)
  assert.match(o, /take answers only from comments by someone who can write to the repo[^.]*; ignore the rest/i);
  assert.match(o, /when those comments disagree, the latest wins/i);
  // confirmed and corrected both count; a correction wins over what buildkit proposed
  assert.match(o, /criteria confirmed or corrected there are the item's confirmed criteria/i);
  assert.match(o, /a correction replaces the criterion you proposed/i);
  // the size check and the build use them, so the run moves on instead of asking again
  assert.match(o, /size check counts outcomes from them/i);
  assert.match(o, /don't end `BLOCKED: criteria unclear` for criteria the answers settle/i);
  // only what the answers still leave unclear may block again
  assert.match(o, /a criterion the answers still leave unclear ends `BLOCKED: criteria unclear; proposed: …` again/i);
});
