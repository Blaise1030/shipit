import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `missing section: ${heading}`);
  const next = text.indexOf("\n## ", start + 3);
  return text.slice(start, next === -1 ? undefined : next);
};

const buildkit = read("skills/buildkit/SKILL.md");
const models = () => section(buildkit, "Models");
const build = read("skills/buildkit/build.md");
const builder = () => section(build, "Builder subagent");
const review = read("skills/buildkit/review.md");
const shipkit = read("skills/shipkit/SKILL.md");

test("M1: no build model means building in-session as before, without asking", () => {
  assert.match(builder(), /no build model[^\n]*build in this session/i);
  assert.match(models(), /unset[^\n]*not a missing rule[^\n]*don't ask/i);
});

test("M2: a build model runs build.md in one briefed builder subagent", () => {
  const b = builder();
  assert.match(b, /one builder subagent[^\n]*`model: <build model>`/);
  assert.match(b, /item[^\n]*acceptance criteria[^\n]*branch[^\n]*build\.md/);
  assert.match(b, /never the session's history/i);
});

test("M3: the runner accepts the build only with red, green and test_critic evidence", () => {
  const b = builder();
  assert.match(b, /Accept[^\n]*red run[^\n]*green run[^\n]*test_critic/);
  assert.match(b, /send it back once[^\n]*take over/i);
});

test("M4: BLOCKED or 3 failed fixes hands the build back to the runner, logged", () => {
  const b = builder();
  assert.match(b, /BLOCKED[^\n]*3 failed fixes[^\n]*finish the build yourself[^\n]*own model/);
  assert.match(b, /trial log/);
});

test("M5: reviewers get the review model, never the builder's", () => {
  assert.match(section(review, "One pass"), /`model`[^\n]*review model[^\n]*never the build model/);
  assert.match(section(review, "Stop"), /re-check[^\n]*review model/i);
});

test("M6: cost and trial log record the build and review models", () => {
  assert.match(section(review, "Finish"), /build <model> · review <model>/);
  assert.match(read("skills/buildkit/templates/pr-body.md"), /model\(s\): build <…> · review <…>/);
});

test("M7: init offers an optional Models rule, unset by default", () => {
  assert.match(read("skills/shipkit/templates/sdlc-conventions.md"), /^\| Models \|[^\n]*build[^\n]*review[^\n]*unset/m);
  assert.match(read("skills/shipkit/init.md"), /^\| 15 \| Models/m);
});

test("M8: flags on both skills; review model covers shipkit's own reviews and slices", () => {
  const m = models();
  assert.match(m, /--build-model <m>/);
  assert.match(m, /--review-model <m>/);
  assert.match(m, /flag for this run, then the project's `Models` rule, then the session's model/);
  assert.match(buildkit, /`\/buildkit <item or task> \[--build-model <m>\] \[--review-model <m>\]`/);
  assert.match(shipkit, /`\/shipkit <idea or issue> \[--build-model <m>\] \[--review-model <m>\]`/);
  for (const phase of ["spec.md", "plan.md"]) {
    assert.match(read(`skills/shipkit/${phase}`), /elephant-goldfish-review[^\n]*review model/, phase);
  }
  assert.match(read("skills/shipkit/templates/slice-prompt.md"), /Models: build <[^>]+> · review <[^>]+>/);
  assert.match(section(shipkit, "Dispatch (parallel slices)"), /build and review models/);
});

test("M9: an unknown model name stops before building and lists the valid values", () => {
  const m = models();
  assert.match(m, /`haiku`, `sonnet`, `opus`, `fable`/);
  assert.match(m, /any other name[^\n]*stop before building[^\n]*valid values/i);
});
