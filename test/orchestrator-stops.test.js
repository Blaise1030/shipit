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
  assert.match(o, /write no code before a `BLOCKED`/i);
});

test("F7.2: unclear criteria under an orchestrator end BLOCKED with proposed Given/When/Then", () => {
  assert.equal(row(/criteria/i), "`BLOCKED: criteria unclear; proposed: <Given/When/Then…>`");
  assert.match(orchestrator().block, /write no code before a `BLOCKED` from either check/i);
  // the old /shipkit-only "end with BLOCKED and the question" wording is replaced, not kept beside it
  assert.doesNotMatch(buildkit, /end with `BLOCKED` and the question/);
});

test("F7.3: a missing project rule under an orchestrator ends BLOCKED naming the rule", () => {
  assert.equal(row(/missing project rule/i), "`BLOCKED: missing rule <name>`");
  // § Project rules, where the missing-rule stop lives, points to the orchestrated ending
  assert.match(section(buildkit, "Project rules"), /under an orchestrator, end `BLOCKED: missing rule <name>`/i);
});

test("F7.4: a /shipkit slice still prints the shipkit size line; other orchestrators get the full check", () => {
  const o = orchestrator().block;
  assert.match(o, /`\/shipkit` slice[^\n]*print `Size check: shipkit slice → OK, one PR`/);
  assert.match(o, /any other orchestrator's item gets the full size check/i);
});
