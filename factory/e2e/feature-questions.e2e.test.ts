import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness/index.ts";

const REQUEST = "factory:request";
const SPEC = "factory:spec";
const BUILDING = "factory:building";
const QUESTION = "factory:question";
const ANSWERED = "factory:answered";
const MARKER = "<!-- shipit-factory:question -->";

// Spec § Approach, "Prompt lines", copied literally.
const SHARED = "You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.";
const SHIPKIT_LINE =
  "You are in an isolated worktree for this feature. Write questions and drafts to GitHub as your Under an orchestrator section says, and end with exactly one report line.";

describe("a big request becomes a feature with questions, and answers move it on", () => {
  let h: Harness;
  beforeEach(() => { h = createHarness(); });
  afterEach(() => h.cleanup());

  function writeConfig() {
    mkdirSync(join(h.home, ".shipit"));
    writeFileSync(
      join(h.home, ".shipit", "shipit.yml"),
      `pollIntervalSeconds: 0.2
concurrency: 3
repos:
  - github: acme/widget
    path: ${h.repo}
`,
    );
  }

  const prompts = () => h.calls("claude").map((c) => c.argv[c.argv.indexOf("-p") + 1]!);
  const issue = (n: number) => h.issues().find((i) => i.number === n)!;
  const start = (polls: number) => {
    const out = h.run(["start", "--max-polls", String(polls)]);
    expect(out.stderr).toBe("");
    expect(out.code).toBe(0);
  };

  it("request too big → spec → questions → answered → spec again with Answers; resumes a spec left building", () => {
    writeConfig();
    h.setIssues([{ repo: "acme/widget", number: 7, title: "Dark mode everywhere", createdAt: "2026-12-01T00:00:00Z", labels: [REQUEST] }]);

    // F3.1: buildkit's size check says too big: #7 moves to spec.
    h.setClaude({ result: "Size check: 3 outcomes\nBLOCKED: too big, 3 outcomes (theme, settings, sync); run /shipkit #7" }, 7);
    start(1);
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]!.split("\n")[0]).toBe("/buildkit #7");
    expect(issue(7).labels).toEqual([SPEC]);

    // F3.3, F3.4: the next poll runs /shipkit spec #7; shipkit opens #8 and #9 as questions and ends QUESTIONS.
    const question = (number: number) => ({ repo: "acme/widget", number, title: `Question ${number}`, body: "❓", labels: [QUESTION], parent: 7 });
    h.setClaude({ result: "QUESTIONS: #8, #9", creates: [question(8), question(9)] }, 7);
    start(1);
    expect(prompts()).toHaveLength(2);
    const spec = prompts()[1]!;
    expect(spec.split("\n")[0]).toBe("/shipkit spec #7");
    expect(spec).toContain(`${SHARED} ${SHIPKIT_LINE}`);
    expect(spec).toMatch(/^Labels: ready=factory:ready question=factory:question$/m);
    expect(spec).not.toMatch(/^Answers:/m);
    expect(issue(7).labels).toEqual([SPEC]);
    for (const n of [8, 9]) expect(issue(n)).toMatchObject({ parent: 7, labels: [QUESTION] });

    // F3.5: with open questions, #7 isn't claimed.
    start(1);
    expect(prompts()).toHaveLength(2);
    expect(issue(7).labels).toEqual([SPEC]);

    // F4.1, F4.2: the owner answers both; the poll closes them, and /shipkit spec #7 runs with Answers.
    h.setIssues(h.issues().map((i) => (i.number === 8 || i.number === 9 ? { ...i, labels: [...i.labels, ANSWERED], comments: ["Go with the recommendation."] } : i)));
    h.setClaude({ result: "QUESTIONS: #12", creates: [question(12)] }, 7);
    start(2);
    for (const n of [8, 9]) expect(issue(n).state).toBe("CLOSED");
    expect(prompts()).toHaveLength(3);
    expect(prompts()[2]!.split("\n")[0]).toBe("/shipkit spec #7");
    expect(prompts()[2]).toMatch(/^Answers: #8, #9$/m);

    // F2.3: a restart with #7 left building in spec resumes it with the spec prompt and its answers.
    h.setIssues(h.issues().map((i) => (i.number === 12 ? { ...i, state: "CLOSED" as const, labels: [...i.labels, ANSWERED] } : i.number === 7 ? { ...i, labels: [SPEC, BUILDING] } : i)));
    h.setClaude({ result: "QUESTIONS: #13", creates: [question(13)] }, 7);
    start(1);
    expect(prompts()).toHaveLength(4);
    expect(prompts()[3]!.split("\n")[0]).toBe("/shipkit spec #7");
    expect(prompts()[3]).toContain(SHIPKIT_LINE);
    expect(prompts()[3]).toMatch(/^Answers: #8, #9, #12$/m);
    expect(issue(7).labels).toEqual([SPEC]);
  });

  it("request with unclear criteria → one marked question sub-issue, reused when the run is retried", () => {
    writeConfig();
    h.setIssues([{ repo: "acme/widget", number: 10, title: "Faster search", createdAt: "2026-12-01T00:00:00Z", labels: [REQUEST] }]);
    const proposed = "Given 10k items, when I search, then results show within 200 ms";
    h.setClaude({ result: `BLOCKED: criteria unclear; proposed: ${proposed}` }, 10);
    start(1);

    const marked = () => h.issues().filter((i) => i.parent === 10 && (i.state ?? "OPEN") === "OPEN" && i.labels.includes(QUESTION) && i.body?.includes(MARKER));
    expect(marked()).toHaveLength(1);
    expect(marked()[0]!.body).toContain(proposed);
    expect(marked()[0]!.body).toMatch(/confirm or correct/i);
    expect(issue(10).labels).toEqual([REQUEST]);

    // A crash after the question was created left #10 building: the run starts again, and its ending reuses the question.
    h.setIssues(h.issues().map((i) => (i.number === 10 ? { ...i, labels: [REQUEST, BUILDING] } : i)));
    start(1);
    expect(prompts()).toHaveLength(2);
    expect(marked()).toHaveLength(1);
    expect(h.issues().filter((i) => i.parent === 10)).toHaveLength(1);
    expect(issue(10).labels).toEqual([REQUEST]);
  });
});
