import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// The skills CLI (skills.sh) parses SKILL.md frontmatter as YAML and skips a
// skill whose frontmatter does not parse. A plain (unquoted) scalar cannot
// contain ": " or " #", so guard every skill against that shape.
test("every skill has YAML-safe frontmatter the skills CLI can discover", () => {
  const dirs = readdirSync(join(root, "skills"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  assert.ok(dirs.length >= 8, `expected at least 8 skills, found ${dirs.length}`);

  for (const dir of dirs) {
    const text = readFileSync(join(root, "skills", dir, "SKILL.md"), "utf8");
    const frontmatter = text.match(/^---\n([\s\S]*?)\n---/);
    assert.ok(frontmatter, `${dir}: missing frontmatter`);
    const lines = frontmatter[1].split("\n");
    assert.equal(lines[0], `name: ${dir}`, `${dir}: name must match its directory`);

    const descIndex = lines.findIndex((l) => l.startsWith("description:"));
    assert.ok(descIndex >= 0, `${dir}: missing description`);
    const value = lines[descIndex].slice("description:".length).trim();
    const isBlockOrQuoted = /^[>|"']/.test(value);
    if (!isBlockOrQuoted) {
      // A plain scalar may continue on indented lines; check the whole value.
      const rest = lines.slice(descIndex + 1).filter((l) => /^\s+\S/.test(l));
      const plain = [value, ...rest.map((l) => l.trim())].join(" ");
      assert.ok(
        !plain.includes(": ") && !plain.includes(" #") && !/^[[{&*!|>'"%@`]/.test(plain),
        `${dir}: plain description is not YAML-safe (": ", " #" or a leading indicator); quote it or use a block scalar`,
      );
    }
  }

  // skills.sh.json groups the repo page; every grouped name must be a real
  // skill and every skill must be grouped exactly once.
  const page = JSON.parse(readFileSync(join(root, "skills.sh.json"), "utf8"));
  const grouped = page.groupings.flatMap((g) => g.skills);
  assert.deepEqual([...grouped].sort(), dirs, "skills.sh.json groupings must list each skill exactly once");
});
