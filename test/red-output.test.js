import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const build = read("skills/buildkit/build.md");
const review = read("skills/buildkit/review.md");
const builderPrompt = read("skills/buildkit/templates/builder-prompt.md");
const watchFail = build.slice(build.indexOf("2. **Watch it fail.**"), build.indexOf("3. **Green.**"));
const FOLDER = /\$\{TMPDIR:-\/tmp\}\/buildkit\/<item>\//;

test("P1: the red run is saved unedited to a per-item folder outside the repo", () => {
  assert.match(watchFail, /Save the run that fails on its assertion,\*\* unedited, in the item's evidence folder outside the repo/);
  // re-check Blocker: the folder must be created before tee writes into it
  assert.match(watchFail, /d="\$\{TMPDIR:-\/tmp\}\/buildkit\/<item>"; mkdir -p "\$d" && <cmd> 2>&1 \| tee "\$d\/red-<test>\.txt"/);
  assert.match(build, /end-to-end test and watch it fail, saving the run as in § The cycle step 2/);
});

test("P2: a missing function or export gets a stub, and stubs are allowed by The rule", () => {
  assert.match(watchFail, /missing function or export is an error, not a failure: add a do-nothing stub/);
  assert.match(build, /A do-nothing stub that only lets a test reach its assertion is allowed/);
});

test("P3: output is pasted by default, whole, with cat, in collapsed blocks", () => {
  assert.match(review, /\*\*Paste the real output under testing,\*\* unless the project's PR rules say not to/);
  assert.doesNotMatch(review, /When the project's rules say to paste output, paste it/);
  // re-check Blocker: no other line may make pasting conditional on the rules asking
  assert.doesNotMatch(review, /output under testing when the rules ask for it/);
  assert.match(review, /Insert it with a command\*\* \(`cat`\), never by retyping or trimming/);
  assert.match(review, /`cat` each file whole: don't filter it through `grep`, `head`, `tail` or `sort`/);
  assert.match(review, /<details><summary>red: <test><\/summary>/);
  assert.match(review, /red-run file that's gone[^\n]*goes back through build\.md § The cycle/);
  assert.match(read("skills/buildkit/templates/pr-body.md"), /<summary>red: <test><\/summary>[\s\S]*cat \$\{TMPDIR:-\/tmp\}\/buildkit\/<item>\/red-<test>\.txt, whole/);
});

test("P4: the builder hands over the evidence folder, and the runner opens each file", () => {
  assert.match(builderPrompt, /DONE:[^\n]*\$\{TMPDIR:-\/tmp\}\/buildkit\/<item>\/ with a red-run file per new test/);
  assert.match(builderPrompt, /BLOCKED:[^\n]*the red-run files saved so far/);
  assert.match(build, /open each one: it exists in the item's evidence folder, names that test, and fails on an assertion, not an error/);
  assert.match(review, FOLDER);
});

test("P5: a test changed later is watched failing again, in build and in review", () => {
  assert.match(watchFail, /If a test's name or assertion changes later\*\*[^\n]*watch it fail again[^\n]*restore it \(`git checkout -- <file>`\)/);
  assert.match(review, /renames a test or changes its assertion, whatever its group, re-runs build\.md § The cycle step 2/);
  assert.match(review, /update the PR's testing section, inserting the red-run files again/);
});
