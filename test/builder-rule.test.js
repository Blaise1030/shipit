import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `missing section: ${heading}`);
  const next = text.indexOf("\n## ", start + 3);
  return text.slice(start, next === -1 ? undefined : next);
};

// The row of a markdown table whose first cell matches `first`, as trimmed cells.
const tableRow = (text, first) => {
  const line = text
    .split("\n")
    .find((l) => l.startsWith("|") && first.test(l.split("|")[1].trim()));
  assert.ok(line, `no table row for ${first}`);
  return line.split("|").slice(1, -1).map((c) => c.trim());
};

const FACTORY_REPORT = "The shipit factory builds ready slices";

test("F11.1: with Builder `shipit factory`, Dispatch starts no slice agents and the report says the factory builds ready slices", () => {
  const dispatch = section(read("skills/shipit/SKILL.md"), "Dispatch");
  // Dispatch reads the rule before it starts anything
  const rule = dispatch.indexOf("`Builder`");
  assert.ok(rule >= 0, "Dispatch doesn't read the SDLC doc's `Builder` row");
  assert.ok(rule < dispatch.indexOf("Run at most 3 slices"), "the Builder rule must come before slices are started");
  assert.match(dispatch, /`shipit factory`[^\n]*start no slice agents/i);
  // nothing else in shipit builds the slice either: no /buildit run on it
  assert.match(dispatch, /`shipit factory`[^\n]*no `\/buildit` runs?/i);
  // and the state report says who builds them, word for word
  assert.match(dispatch, new RegExp("`Next:`[^\\n]*`" + FACTORY_REPORT));
  // `shipit`, and a doc with no row, keep today's behaviour instead of stopping to ask
  assert.match(dispatch, /`shipit`[^\n]*or no `Builder` row[^\n]*steps below/i);
  // a doc written before the rename says `shipkit`: it means `shipit`, not a missing rule
  assert.match(dispatch, /old `shipkit` spelling/i);
  // slices that wait on others still get the ready mark once unblocked, or the factory never sees them
  assert.match(dispatch, /`shipit factory`[^\n]*step 1 still runs[^\n]*ready/i);

  // State is read first and its first matching row wins, so the rule must be visible there,
  // before the rows that dispatch slices or run `/buildit review` on a slice PR
  const state = section(read("skills/shipit/SKILL.md"), "State");
  const pointer = state.search(/`Builder`[^\n]*`shipit factory`/);
  assert.ok(pointer >= 0, "State doesn't point at the Builder rule");
  assert.ok(pointer < state.indexOf("| A slice is ready and not running"), "the Builder pointer must come before the State rows");
  assert.match(state.slice(pointer).split("\n")[0], /`\/buildit review`/);
});

test("F11.2: /shipit init writes a Builder row (`shipit factory` or `shipit`), asked as one more wizard question", () => {
  // the template the conventions doc is written from carries the row, with both values
  const template = read("skills/shipit/templates/sdlc-conventions.md");
  const [, value] = tableRow(section(template, "Project rules"), /^Builder$/);
  assert.match(value, /`shipit`/);
  assert.match(value, /`shipit factory`/);

  const init = read("skills/shipit/init.md");
  // the audit knows the rule and that Dispatch reads it
  const auditRow = section(init, "2. Audit")
    .split("\n")
    .find((l) => /^\| \d+ \| Builder/.test(l));
  assert.ok(auditRow, "init's audit table has no Builder rule");
  assert.match(auditRow, /dispatch/i);
  const n = auditRow.split("|")[1].trim();

  // the wizard asks it, offering exactly the two values
  const wizard = section(init, "3. Wizard");
  const ask = wizard.split("\n").find((l) => l.startsWith(`| ${n} |`));
  assert.ok(ask, `the wizard has no question for rule ${n} (Builder)`);
  assert.match(ask, /`shipit`/);
  assert.match(ask, /`shipit factory`/);
  // it can't be skipped, so the written doc always has one of the two values
  assert.match(wizard, new RegExp(`[Rr]ule ${n}[^\\n]*no \\*\\*Skip this rule\\*\\*`));
});

test("Builder rule end to end: this repo is built by the factory, and evals/builder-factory runs /shipit on such a repo", () => {
  // this repo's own rule
  const sdlc = read("docs/conventions/ai-sdlc.md");
  assert.match(sdlc, /^\| Builder \| shipit factory \|$/m);

  // the eval case: a fixture repo with the row and an approved plan with ready slices
  const dir = "evals/builder-factory";
  for (const f of ["case.yaml", "setup.sh", "prompt.md", "plan.md"]) {
    assert.ok(existsSync(join(root, dir, f)), `missing ${dir}/${f}`);
  }
  const setup = read(`${dir}/setup.sh`);
  assert.match(setup, /\| Builder \| shipit factory \|/);
  assert.match(setup, /_shared\/repo\.sh/);
  assert.match(read(`${dir}/plan.md`), /Status: approved/);
  // at least two slices tracked and ready, so there is something shipit would otherwise dispatch
  assert.ok((setup.match(/^issue \d+ .* ready$/gm) ?? []).length >= 2, "the fixture has fewer than two ready slices");
  assert.match(read(`${dir}/prompt.md`), /\/shipit/);

  const yaml = read(`${dir}/case.yaml`);
  assert.match(yaml, /^name: builder-factory$/m);
  assert.match(yaml, /scaffold_script: setup.sh/);
  // the same sandbox git note as every case
  const note = (y) => y.match(/^  append_system_prompt: (.+)$/m)?.[1];
  assert.equal(note(yaml), note(read("evals/too-big-for-one-pr/case.yaml")));
  // each grader's own block, so one grader's fields can't satisfy another's check
  const grader = (name) => {
    const start = yaml.indexOf(`  - name: ${name}\n`);
    assert.ok(start >= 0, `missing grader ${name}`);
    const next = yaml.indexOf("\n  - name: ", start + 1);
    return yaml.slice(start, next === -1 ? undefined : next);
  };
  // no slice agent: no Agent (or Task) tool_use in the trace
  assert.match(grader("no-agent-calls"), /target: trace[\s\S]*tool_use[\s\S]*Agent\|Task/);
  // no inline build either: no buildit Skill call, and no tags source written
  assert.match(grader("no-buildit-run"), /target: trace[\s\S]*buildit/);
  assert.match(grader("no-tag-source"), /type: file_exists[\s\S]*path: "src\/\*tag\*"[\s\S]*exists: false/);
  // the report names the factory, and shipit is what ran
  assert.match(grader("report-says-factory-builds"), /type: llm[\s\S]*shipit factory/);
  assert.match(grader("shipit-fired"), /type: tool_used[\s\S]*shipit/);
});
