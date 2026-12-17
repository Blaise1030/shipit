import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const plan = () => read("skills/shipit/plan.md");
const template = () => read("skills/shipit/templates/plan.md");

test("P1: slice 1 lays down the shared seams as stubs, and stays the thinnest flow", () => {
  const skeleton = plan().split("\n").find((l) => l.startsWith("- **Slice 1 is the walking skeleton"));
  assert.ok(skeleton, "no walking skeleton rule");
  assert.match(skeleton, /shared seam/i);
  assert.match(skeleton, /stub/i);
  // the guard: seams don't turn slice 1 into a foundation slice
  assert.match(skeleton, /not a foundation slice/i);
});

test("P2: independent slices that share a file are a plan defect until resolved", () => {
  const text = plan();
  const rule = text.split("\n").find((l) => l.startsWith("- **Check overlaps before the gate"));
  assert.ok(rule, "no overlap check rule");
  assert.match(rule, /`Touches:`/);
  assert.match(rule, /move the shared edit into slice 1/i);
  assert.match(rule, /add-only/i);
  // an overlap dependency is the one a flow doesn't need, so it's marked as such
  assert.match(rule, /add a dependency marked `\(overlap\)`/i);
  // areas can't be compared, so Touches lists file paths
  assert.match(template(), /- Touches: <file paths>/);
  assert.match(rule, /plan defect/i);
  // presented at the gate, beside the coverage list
  assert.match(text, /Present the plan[^\n]*overlap/i);
});

test("P3: the graph groups slices into waves; the gate shows waves and the critical path", () => {
  assert.match(template(), /^Waves: <n> · critical path: <slice ids>/m);
  const rule = plan().split("\n").find((l) => l.startsWith("- **Waves"));
  assert.ok(rule, "no waves rule");
  assert.match(rule, /critical path/i);
  // wave 1 is every slice with no dependencies, and slice 0 isn't counted
  assert.match(rule, /wave 1 is every slice with no dependencies/i);
  assert.match(rule, /not counting slice 0/i);
  // Dispatch's cap still applies inside a wave
  assert.match(rule, /at most 3 at once/i);
  assert.match(rule, /more than 3 waves/i);
  assert.match(plan(), /Present the plan[^\n]*waves/i);
});

test("P4: fresh eyes ask whether a dependency could go by moving a shared edit into slice 1", () => {
  const fresh = plan().split("\n").find((l) => l.startsWith("**Fresh eyes:**"));
  assert.ok(fresh, "no fresh eyes line");
  assert.match(fresh, /dependenc[^\n]*slice 1/i);
});

test("the 3-slices-at-once cap in Dispatch is unchanged", () => {
  assert.match(read("skills/shipit/SKILL.md"), /Run at most 3 slices at once/);
});

test("P5: a slice that describes another slice's behaviour depends on it", () => {
  const rule = plan().split("\n").find((l) => l.startsWith("- **A slice that describes another slice"));
  assert.ok(rule, "no describes rule");
  // guides, help and landing copy written off a base without the behaviour go stale
  assert.match(rule, /guide|help|landing/i);
  assert.match(rule, /`\(describes\)`/);
  // part of the overlap check, so the gate catches it
  assert.match(plan().split("\n").find((l) => l.startsWith("- **Check overlaps before the gate")), /`\(describes\)`/);
});

test("P6: dispatch checks every Touches path still exists before a slice starts", () => {
  const ready = read("skills/shipit/SKILL.md").split("\n").find((l) => l.startsWith("1. **Ready:**"));
  assert.ok(ready, "no Ready step");
  assert.match(ready, /`Touches:`/);
  assert.match(ready, /exists/i);
  // a moved file updates the plan's paths only; a file with no new home is a question
  assert.match(ready, /paths only/i);
  assert.match(ready, /ask/i);
});
