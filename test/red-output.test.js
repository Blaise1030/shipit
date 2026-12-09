import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const build = read("skills/buildkit/build.md");
const review = read("skills/buildkit/review.md");
const watchFail = build.split("\n").find((l) => l.startsWith("2. **Watch it fail.**")) ?? "";

test("the red run is saved unedited to a file outside the repo", () => {
  assert.match(watchFail, /Save the runner's output, unedited, to a file outside the repo/);
  assert.match(watchFail, /2>&1 \| tee/);
});

test("a missing function or export gets a stub so the assertion fails, not the import", () => {
  assert.match(watchFail, /missing function or export is an error, not a failure: add a stub/);
});

test("the PR inserts saved output with a command, keeping the runner's summary lines", () => {
  assert.match(review, /Insert output with a command[^\n]*`cat`[^\n]*never by retyping or trimming/);
  assert.match(review, /`ℹ tests`, `ℹ pass`, `ℹ fail`/);
});

test("the builder hands over the saved red-run files", () => {
  assert.match(read("skills/buildkit/templates/builder-prompt.md"), /paths of the saved red-run files/);
});

test("the saved file is pasted whole, not filtered", () => {
  assert.match(review, /`cat` each file whole: don't filter it through `grep`, `head`, `tail` or `sort`/);
});

test("a test changed after its red run is watched failing again", () => {
  assert.match(watchFail, /If a test's name or assertion changes later[^\n]*watch it fail again[^\n]*the red run of the test as it is now/);
});
