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

const review = read("skills/buildit/review.md");
const onePass = section(review, "One pass");
const findings = section(review, "PR findings");
const stop = section(review, "Stop");

test("R1: pass 1 uses one code+design reviewer and no second test_critic", () => {
  assert.match(onePass, /one fresh subagent[^\n]*code and design/i);
  assert.match(onePass, /design_critic/);
  assert.doesNotMatch(onePass, /test_critic(?![^\n]*already ran)/, "test_critic must not run again in pass 1");
  const subagents = onePass.match(/^\d+\. \*\*/gm) ?? [];
  assert.equal(subagents.length, 3, "pass 1 lists exactly 3 reviewers: code+design, comprehension, security");
  assert.match(onePass, /test_critic[^\n]*already ran in build/i);
});

test("R2: buildit re-classifies findings, ignoring the reviewer's label", () => {
  assert.match(findings, /ignore the reviewer's own severity/i);
  for (const group of ["Blocker", "Major", "Nit"]) {
    assert.match(findings, new RegExp(`\\*\\*${group}:\\*\\*`), `missing group ${group}`);
  }
  const blocker = findings.match(/\*\*Blocker:\*\*[^\n]*/)[0];
  for (const part of [/acceptance criterion/, /security hole/, /can't-fail test/, /required check red for a real failure/]) {
    assert.match(blocker, part);
  }
});

test("R3: pass 1 fixes Blockers, Majors and Nits; contested goes to the human", () => {
  assert.match(stop, /pass 1[^\n]*fix every \*\*Blocker\*\*, \*\*Major\*\* and \*\*Nit\*\*/i);
  assert.match(findings, /\*\*Contested[^\n]*\*\*Don't fix it\.\*\*/);
});

test("R4: Majors and Nits never start another pass", () => {
  assert.match(stop, /Majors and Nits never start another pass/i);
});

test("R5: passes 2-3 are one fresh reviewer on the fix commits only", () => {
  assert.match(stop, /only after a Blocker fix[^\n]*one fresh subagent[^\n]*only the Blocker-fix commits[^\n]*the Blockers they address/i);
});

test("R6: Majors and Nits found after pass 1 are left for the human", () => {
  assert.match(stop, /after pass 1[^\n]*Majors and Nits[^\n]*(left|leave)[^\n]*human/i);
});

test("R7: 3-pass limit and required checks on the final commit stay", () => {
  assert.match(stop, /3 passes in total/);
  assert.match(stop, /every required check pass/i);
  assert.match(findings, /changes behaviour goes through build\.md's cycle: the test fails first/);
});

test("callers agree: SKILL summaries no longer say Blockers only / nits wait", () => {
  const buildit = read("skills/buildit/SKILL.md");
  assert.doesNotMatch(buildit, /fix Blockers only/);
  const shipit = read("skills/shipit/SKILL.md");
  assert.doesNotMatch(shipit, /nits wait for the human/);
  const egr = read("skills/elephant-goldfish-review/SKILL.md");
  assert.doesNotMatch(egr, /\| PR \(its description and diff\) \| `comprehension`, `design_critic`, `test_critic`/);
  assert.match(egr, /When called from buildit's review\.md, its \*\*PR findings\*\* and \*\*Stop\*\* rules replace/);
  assert.match(buildit, /\| PR with no review summary comment yet \| review\.md, pass 1 \|/);
  assert.match(shipit, /pass 1 if it has no review summary yet/);
});

test("R8: findings are posted to the PR as one inline review, then resolved in their threads", () => {
  assert.match(onePass, /pulls\/<pr number>\/reviews/);
  assert.match(onePass, /event[^\n]*COMMENT/);
  assert.match(onePass, /inline comment[^\n]*diff line/i);
  assert.match(onePass, /not on a changed line[^\n]*review body/i);
  assert.match(onePass, /you post[^\n]*not the reviewers/i);
  assert.match(onePass, /--input/);
  assert.match(onePass, /\*\*Declined:\*\*/, "declined findings are posted too, so their evidence has a thread");
  assert.match(onePass, /review body[^\n]*answer[^\n]*summary comment/i);
  assert.match(onePass, /security finding[^\n]*(not|never) post[^\n]*until[^\n]*fixed/i);
  assert.match(findings, /Reply in the comment's own thread/);
  assert.doesNotMatch(stop, /listed in the PR summary/, "summary no longer lists findings");
  const finish = section(review, "Finish");
  assert.match(finish, /link to each posted review[^\n]*(don't|not) list/i);
});
