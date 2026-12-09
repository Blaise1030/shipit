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
  assert.match(builder(), /\*\*set\*\* when a flag or the project's `Models` rule names one/);
  assert.match(builder(), /no build model set, build in this session/i);
  assert.match(models(), /unset[^\n]*not a missing rule[^\n]*don't ask/i);
});

test("M2: a build model runs build.md in one briefed builder subagent", () => {
  const b = builder();
  assert.match(b, /one builder subagent with `model: <build model>`, briefed with \[templates\/builder-prompt\.md\][^\n]*never the session's history/);
  assert.match(b, /Run steps 1–3 yourself/);
  const t = read("skills/buildkit/templates/builder-prompt.md");
  for (const part of [/## Item/, /Acceptance criteria:/, /Branch:/, /steps 4–7 only/]) assert.match(t, part);
  // Blocker 2: the builder must not recurse or carry on into review
  assert.match(t, /Don't run step 8, § Builder subagent or the Gate line\. Don't start subagents, open review\.md, push or open a PR\./);
});

test("M3: the runner accepts the build only with red, green and test_critic evidence", () => {
  const b = builder();
  // Blocker 1: test_critic runs in the runner, on the review model
  assert.match(b, /On `DONE`, run step 8 yourself: `test_critic`, on the review model/);
  // re-check Blockers: the runner fixes findings itself; no second builder, so no rebuild and no reset budget
  assert.match(b, /Fix its findings yourself, through § The cycle, on your own model\. Don't start another builder\./);
  assert.doesNotMatch(read("skills/buildkit/templates/builder-prompt.md"), /Findings to fix/);
  assert.match(b, /\*\*Accept\*\* only with evidence: the saved red-run file of each new test \(open each one[^\n]*green run[^\n]*`test_critic` findings resolved/);
  assert.match(b, /If any is missing, take over for that part: a test with no red run is redone through § The cycle/);
});

test("M4: BLOCKED or 3 failed fixes hands the build back to the runner, logged", () => {
  const b = builder();
  assert.match(b, /\*\*Take over\*\* on `BLOCKED` \(including 3 failed fixes[^\n]*finish the build yourself, on your own model/);
  // Blocker 3: one fresh budget, then the 3-fix stop rule applies
  assert.match(b, /one fresh budget of 3 from you; if that fails too[^\n]*stop and mark the item blocked/);
  assert.match(read("skills/buildkit/templates/builder-prompt.md"), /3 failed fixes, stop at once and report it as BLOCKED/);
  assert.match(b, /Log every takeover[^\n]*\| takeover \|/);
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

test("review findings: flags on every invocation, one-invocation scope, start-of-run check", () => {
  const m = models();
  assert.match(m, /Every `\/buildkit` and `\/shipkit` invocation accepts them, resume included/);
  assert.match(m, /last for that one invocation/);
  assert.match(m, /check both values \(flag or rule\) before any work/);
  assert.match(shipkit, /^Models: build <m\|session> · review <m\|session>/m);
});

test("review findings: spec and plan cost records name both models", () => {
  for (const p of ["skills/shipkit/spec.md", "skills/shipkit/plan.md", "skills/shipkit/SKILL.md"]) {
    assert.match(read(p), /\| <model> · review <model> \|/, p);
    assert.doesNotMatch(read(p), /\| cost \$<n\|unknown> \| <model> \| <note>/, p);
  }
  for (const p of ["skills/shipkit/templates/spec.md", "skills/shipkit/templates/plan.md"]) {
    assert.match(read(p), /· model <model> · review <model> ·/, p);
  }
});

test("review findings: init never asks for Models, and the model list lives in one place", () => {
  const init = read("skills/shipkit/init.md");
  assert.match(init, /\| 15 \| Models[^\n]*counts it \*\*set\*\* even when absent[^\n]*never asks/);
  assert.doesNotMatch(init, /^\| 15 \| Optional: a build model/m);
  for (const p of ["skills/shipkit/templates/sdlc-conventions.md", "skills/shipkit/templates/slice-prompt.md"]) {
    assert.doesNotMatch(read(p), /haiku/, p);
  }
});
