import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

test("spec template has a Cost header line", () => {
  const t = read("skills/shipkit/templates/spec.md");
  assert.match(t, /^- Cost:/m);
});

test("plan template has a Cost header line", () => {
  const t = read("skills/shipkit/templates/plan.md");
  assert.match(t, /^- Cost:/m);
});

test("PR body template has a Cost section", () => {
  const t = read("skills/buildkit/templates/pr-body.md");
  assert.match(t, /^## Cost/m);
  assert.match(t, /Build:.*Review:.*Demo:/s);
});

test("buildkit DONE line includes cost", () => {
  const t = read("skills/buildkit/SKILL.md");
  assert.match(t, /DONE:.*cost \$/);
});

test("buildkit Done requires Cost when recording is on", () => {
  const t = read("skills/buildkit/SKILL.md");
  assert.match(t, /When Cost recording is on[\s\S]*Cost[\s\S]*When Cost recording is off/);
  assert.match(t, /cost \$/);
});

test("review Finish fills Cost once and honors opt-out", () => {
  const t = read("skills/buildkit/review.md");
  assert.match(t, /## Finish[\s\S]*Cost/);
  assert.match(t, /exactly one trial log line/);
  assert.match(t, /If Cost recording is off/);
});

test("spec phase records Cost before the gate", () => {
  const t = read("skills/shipkit/spec.md");
  assert.match(t, /Cost/);
  assert.match(t, /trial log/i);
});

test("plan phase records Cost before the gate", () => {
  const t = read("skills/shipkit/plan.md");
  assert.match(t, /Cost/);
  assert.match(t, /trial log/i);
});

test("shipkit merge gate includes Cost and Always logs it", () => {
  const t = read("skills/shipkit/SKILL.md");
  assert.match(t, /Merge \|.*[Cc]ost/);
  assert.match(t, /cost \$/);
  assert.match(t, /\$<n>\+unknown|partial sum/i);
});

test("slice prompt requires cost in DONE", () => {
  const t = read("skills/shipkit/templates/slice-prompt.md");
  assert.match(t, /cost/i);
});

test("retro Numbers has a Cost column", () => {
  const t = read("skills/shipkit/templates/retro.md");
  assert.match(t, /\|.*Cost.*\|/);
});

test("demokit writes a cost sidecar", () => {
  const t = read("skills/demokit/SKILL.md");
  assert.match(t, /\.cost\.json/);
});

test("SDLC conventions include Cost recording", () => {
  const t = read("skills/shipkit/templates/sdlc-conventions.md");
  assert.match(t, /Cost recording/i);
});

test("init audits and asks about Cost recording", () => {
  const t = read("skills/shipkit/init.md");
  assert.match(t, /Cost recording/i);
});
