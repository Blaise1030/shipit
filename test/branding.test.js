import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");

test("the three user-facing skills use the it names", () => {
  const shipit = read("skills/shipit/SKILL.md");
  assert.match(shipit, /^name: shipit$/m);
  assert.match(shipit, /^# ShipIt$/m);
  assert.match(shipit, /\/shipit/);
  assert.match(shipit, /\/buildit/);

  const buildit = read("skills/buildit/SKILL.md");
  assert.match(buildit, /^name: buildit$/m);
  assert.match(buildit, /^# BuildIt$/m);
  assert.match(buildit, /\/buildit/);
  assert.match(buildit, /\/shipit/);

  const showit = read("skills/showit/SKILL.md");
  assert.match(showit, /^name: showit$/m);
  assert.match(showit, /^# ShowIt$/m);
  assert.match(showit, /\/showit/);
  assert.ok(existsSync(join(root, "skills/showit/showit.ts")));
  assert.doesNotMatch(read("skills/showit/wizard.html"), /Demo kit/);
  assert.doesNotMatch(read("skills/showit/wizard.mjs"), /Demo kit/);
});

test("the old commands stay as deprecated aliases for the new skills", () => {
  for (const [alias, target] of [
    ["ship" + "kit", "shipit"],
    ["build" + "kit", "buildit"],
    ["demo" + "kit", "showit"],
    ["demo" + "it", "showit"],
  ]) {
    const skill = read(`skills/${alias}/SKILL.md`);
    assert.match(skill, new RegExp(`^name: ${alias}$`, "m"), alias);
    assert.match(skill, new RegExp(`Deprecated alias for ${target}\\.`), `${alias} points to ${target}`);
    assert.match(skill, new RegExp(`Load the \`${target}\` skill`), `${alias} loads ${target}`);
    assert.match(skill, /deprecated alias/i, alias);
  }
});

test("routing, readme and factory prompts use the new names", () => {
  const hook = read("hooks/session-start.sh");
  assert.match(hook, /\bshipit\b/);
  assert.match(hook, /\bbuildit\b/);
  assert.doesNotMatch(hook, /shipkit|buildkit|demokit|demoit/);

  const readme = read("README.md");
  assert.match(readme, /Build it\. Ship it\. Show it\./);
  assert.match(readme, /\/shipit/);
  assert.match(readme, /\/buildit/);
  assert.match(readme, /\/showit/);

  const stages = read("factory/src/stages.ts");
  assert.match(stages, /\/shipit \$\{stage\}/);
  assert.match(stages, /\/buildit #/);
});
