import { describe, expect, it, vi } from "vitest";
import { DEFAULT_LABELS, type FactoryConfig } from "./config.ts";
import type { GitHub, Issue } from "./github.ts";
import { createFactory, poll, type PollDeps } from "./poll.ts";
import { ORCHESTRATOR_SENTENCE, SHIPIT_LINE, type RunRequest, type RunResult } from "./runner.ts";
import { UNTRUSTED_MARKER } from "./trust.ts";

const LABELS = { ...DEFAULT_LABELS, request: "q:request", spec: "q:spec", building: "q:building", blocked: "q:blocked", question: "q:question", answered: "q:answered" };
const MARKER = "<!-- shipit-factory:question -->";

type FakeIssue = Issue & { state: "OPEN" | "CLOSED"; parent?: number; comments: string[]; actors: Record<string, string | null> };

const issue = (number: number, labels: string[], over: Partial<FakeIssue> = {}): FakeIssue =>
  ({ number, title: `#${number}`, body: "", createdAt: `2026-12-0${number % 9 + 1}T00:00:00Z`, labels, state: "OPEN", comments: [], actors: {}, ...over });

function config(concurrency = 2): FactoryConfig {
  return {
    pollIntervalSeconds: 60, concurrency, runTimeoutMinutes: 90, worktreeRoot: "/wt", logDir: "/logs",
    models: {}, labels: LABELS, allowedTools: ["Read"], ui: { port: 0 }, repos: [{ github: "acme/widget", path: "/src/widget" }],
  };
}

/**
 * One repo's issues in memory, with sub-issues, closing and creating; who added each label is `actors`
 * (default `owner`, an admin; null: the events feed doesn't show it yet). `fail` makes the named calls throw.
 */
function memoryGitHub(issues: FakeIssue[]) {
  const created: { title: string; body: string; labels: string[]; parent?: number }[] = [];
  const closed: number[] = [];
  const fail = new Set<string>();
  const find = (n: number) => issues.find((i) => i.number === n)!;
  const github: GitHub = {
    issue: async () => { throw new Error("gh issue view: not used here"); },
    async issuesWithLabel(_repo, label) {
      return issues.filter((i) => i.state === "OPEN" && i.labels.includes(label));
    },
    async setLabels(_repo, n, add, remove) {
      const i = find(n);
      i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add.filter((l) => !i.labels.includes(l))];
    },
    async createIssue(_repo, title, text, labels, parent) {
      if (typeof text !== "string") throw new Error("questions never attach files");
      const body = text;
      const number = Math.max(...issues.map((i) => i.number)) + 1;
      created.push({ title, body, labels, parent });
      issues.push(issue(number, labels, { title, body, author: "factory-bot" }));
      if (parent !== undefined) await github.addSubIssue("acme/widget", parent, number);
      return { number, url: `https://github.com/acme/widget/issues/${number}` };
    },
    async addSubIssue(_repo, parent, child) {
      if (fail.has("addSubIssue")) throw new Error("HTTP 502");
      find(child).parent = parent;
    },
    async subIssues(_repo, parent) {
      if (fail.has(`subIssues ${parent}`)) throw new Error("HTTP 502");
      return issues.filter((i) => i.parent === parent).map((i) => ({ repo: "acme/widget", number: i.number, state: i.state, labels: i.labels, body: i.body }));
    },
    async closeIssue(_repo, n, comment) {
      closed.push(n);
      find(n).state = "CLOSED";
      if (comment !== undefined) find(n).comments.push(comment);
    },
    async comment(_repo, n, body) { find(n).comments.push(body); },
    async hasCommentWithMarker(_repo, n, marker) { return find(n).comments.some((c) => c.includes(marker)); },
    linkedPr: async () => null,
    missingLabels: async () => [],
    createLabels: async () => {},
    labelActor: async (_repo, n, label) => (label in find(n).actors ? find(n).actors[label]! : "owner"),
    viewer: async () => "factory-bot", comments: async () => [],
    permission: async (_repo, user) => (user === "mallory" ? "read" : "admin"),
  };
  return { github, issues, created, closed, find, fail };
}

/** Deps with no git or claude; each run ends when the test calls `end(<n>, result)`. */
function deps(github: GitHub) {
  const requests: RunRequest[] = [];
  const enders = new Map<number, (r: RunResult) => void>();
  const d: PollDeps = {
    github,
    fetchDefaultTip: async () => "abc123",
    readAtCommit: async (_clone, _commit, path) => ({
      "AGENTS.md": "[rules](docs/conventions/ai-sdlc.md)",
      "docs/conventions/ai-sdlc.md": `| Labels | ready: \`${LABELS.ready}\` · blocked: \`${LABELS.blocked}\` |`,
    } as Record<string, string>)[path] ?? null,
    ensureWorktree: async () => "reused",
    startRun: (req) => {
      requests.push(req);
      return { result: new Promise<RunResult>((r) => enders.set(req.issue, r)), logFile: "/logs/x.jsonl", stop() {} };
    },
    log: () => {},
    warn: (line) => { throw new Error(line); },
  };
  return { d, requests, end: (n: number, r: RunResult) => enders.get(n)!(r) };
}

const unclear = (text: string): RunResult => ({ kind: "blocked", line: `BLOCKED: criteria unclear; proposed: ${text}` });

describe("a request with unclear criteria gets one question (F3.2)", () => {
  it("F3.2: opens one marked question sub-issue holding the proposal and asking to confirm or correct it; the request keeps request, loses building", async () => {
    const gh = memoryGitHub([issue(10, [LABELS.request])]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    end(10, unclear("Given 10k items, when I search, then results show within 200 ms"));
    await poll(factory);

    expect(gh.created).toHaveLength(1);
    const q = gh.issues.find((i) => i.parent === 10)!;
    expect(q.labels).toEqual([LABELS.question]);
    expect(q.state).toBe("OPEN");
    expect(q.body).toContain(MARKER);
    expect(q.body).toContain("Given 10k items, when I search, then results show within 200 ms");
    expect(q.body).toMatch(/confirm or correct .* in a comment/i);
    expect(gh.find(10).labels).toEqual([LABELS.request]);
    // Its open question keeps it from running again (rule 2).
    expect(requests).toHaveLength(1);
  });

  it("F3.2, rule 7: reuses the open marked question a crashed earlier attempt left, instead of opening another", async () => {
    const left = issue(11, [LABELS.question], { parent: 10, body: `${MARKER}\nold proposal` });
    const gh = memoryGitHub([issue(10, [LABELS.request, LABELS.building]), left]);
    const { d, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory); // resumes #10
    end(10, unclear("new proposal"));
    await poll(factory);
    expect(gh.created).toHaveLength(0);
    expect(gh.issues.filter((i) => i.parent === 10)).toHaveLength(1);
    expect(gh.find(10).labels).toEqual([LABELS.request]);
    // The question is reused as it is: its proposal is the one the owner may already be answering.
    expect(left.body).toBe(`${MARKER}\nold proposal`);
  });

  it("F3.2, rule 7: a closed (answered) marked question isn't reused: unclear again opens a new one, which holds the request", async () => {
    const answeredBefore = issue(11, [LABELS.question, LABELS.answered], { parent: 10, body: `${MARKER}\nold`, state: "CLOSED" });
    const gh = memoryGitHub([issue(10, [LABELS.request]), answeredBefore]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    expect(requests[0]!.prompt.split("\n").at(-1)).toBe("Answers: #11");
    end(10, unclear("still unclear"));
    await poll(factory);
    expect(gh.created).toHaveLength(1);
    expect(gh.issues.filter((i) => i.parent === 10 && i.state === "OPEN").map((i) => i.body.includes("still unclear"))).toEqual([true]);
    await poll(factory);
    expect(requests).toHaveLength(1);
  });
});

describe("open questions hold a stage; answers move it on", () => {
  it("F3.5: doesn't claim a request or spec with an open question sub-issue; claims one whose questions are all closed", async () => {
    const gh = memoryGitHub([
      issue(1, [LABELS.request]), issue(2, [LABELS.question], { parent: 1 }),
      issue(3, [LABELS.spec]), issue(4, [LABELS.question], { parent: 3 }),
      // An open sub-issue without the question label isn't a question (rule 1).
      issue(5, [LABELS.spec]), issue(6, ["bug"], { parent: 5 }),
    ]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(3), d));
    expect(requests.map((r) => r.issue)).toEqual([5]);
    expect(gh.find(1).labels).toEqual([LABELS.request]);
    expect(gh.find(3).labels).toEqual([LABELS.spec]);
  });

  it("F4.1: closes an open question once a collaborator adds answered; leaves one a read-only user answered, with the untrusted comment", async () => {
    const gh = memoryGitHub([
      issue(7, [LABELS.spec]),
      issue(8, [LABELS.question, LABELS.answered], { parent: 7 }),
      issue(9, [LABELS.question, LABELS.answered], { parent: 7, actors: { [LABELS.answered]: "mallory" } }),
      // answered on an issue that isn't a question (rule 1) is not the factory's to act on.
      issue(20, [LABELS.ready, LABELS.answered]),
    ]);
    const { d, requests } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    await poll(factory);
    expect(gh.find(8).state).toBe("CLOSED");
    expect(gh.find(9).state).toBe("OPEN");
    expect(gh.find(20).state).toBe("OPEN");
    expect(gh.closed).toEqual([8]);
    // One untrusted comment however many polls ignore it (F9.2).
    expect(gh.find(9).comments.filter((c) => c.includes(UNTRUSTED_MARKER))).toHaveLength(1);
    // #9 is still open, so #7 waits.
    expect(requests.filter((r) => r.issue === 7)).toHaveLength(0);
  });

  it("F9: a question closed without answered from a collaborator still holds its stage and isn't named in Answers", async () => {
    const gh = memoryGitHub([
      // Closed by someone, never answered.
      issue(7, [LABELS.spec]), issue(8, [LABELS.question], { parent: 7, state: "CLOSED" }),
      // Answered by a read-only user, then closed.
      issue(10, [LABELS.request]), issue(11, [LABELS.question, LABELS.answered], { parent: 10, state: "CLOSED", actors: { [LABELS.answered]: "mallory" } }),
      // Answered by a collaborator and closed: runs, naming only that one.
      issue(12, [LABELS.spec]), issue(13, [LABELS.question, LABELS.answered], { parent: 12, state: "CLOSED" }),
    ]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(3), d));
    expect(requests.map((r) => [r.issue, r.prompt.split("\n").at(-1)])).toEqual([[12, "Answers: #13"]]);
  });

  it("F4.2: runs a spec again once its questions are closed, with Answers: naming every answered question", async () => {
    const gh = memoryGitHub([
      issue(7, [LABELS.spec]),
      issue(8, [LABELS.question, LABELS.answered], { parent: 7 }),
      issue(9, [LABELS.question, LABELS.answered], { parent: 7, state: "CLOSED" }),
      // A closed sub-issue that isn't a question isn't an answer.
      issue(12, ["bug"], { parent: 7, state: "CLOSED" }),
    ]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(), d));
    expect(requests).toHaveLength(1);
    expect(requests[0]!.prompt.split("\n")[0]).toBe("/shipit spec #7");
    expect(requests[0]!.prompt.split("\n").at(-1)).toBe("Answers: #8, #9");
    expect(gh.find(7).labels).toEqual([LABELS.spec, LABELS.building]);
  });

  it("F4.2: runs a request again with Answers: once its question is answered", async () => {
    const gh = memoryGitHub([issue(10, [LABELS.request]), issue(11, [LABELS.question, LABELS.answered], { parent: 10, body: MARKER })]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(), d));
    expect(requests.map((r) => [r.prompt.split("\n")[0], r.prompt.split("\n").at(-1)])).toEqual([["/buildit #10", "Answers: #11"]]);
  });
});

describe("a spec run (F3.3, F3.4)", () => {
  it("F3.3: claims a runnable spec (building added, spec kept) and runs /shipit spec #<n> with the orchestrator, shipit and label lines", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.spec])]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(), d));
    expect(gh.find(7).labels).toEqual([LABELS.spec, LABELS.building]);
    expect(requests).toEqual([{
      repo: "acme/widget", issue: 7, worktree: "/wt/acme-widget/issue-7",
      prompt: `/shipit spec #7\n\n${ORCHESTRATOR_SENTENCE} ${SHIPIT_LINE}\nLabels: ready=${LABELS.ready} question=${LABELS.question}`,
    }]);
  });

  it("F3.4: a spec run ending QUESTIONS keeps spec, loses building, and waits on the questions shipit opened", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.spec])]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    gh.issues.push(issue(8, [LABELS.question], { parent: 7 }), issue(9, [LABELS.question], { parent: 7 }));
    end(7, { kind: "questions", issues: [8, 9] });
    await poll(factory);
    expect(gh.find(7).labels).toEqual([LABELS.spec]);
    expect(gh.find(7).comments).toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it("blocks a spec run whose QUESTIONS line names an issue that isn't a question sub-issue, so it can't rerun every poll; says which", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.spec]), issue(8, [LABELS.question], { parent: 7 }), issue(9, ["bug"], { parent: 7 })]);
    const { d, requests, end } = deps(gh.github);
    d.warn = () => {};
    const factory = createFactory(config(), d);
    // #8 starts closed and answered, so #7 runs; the run then names #8, #9 (not a question) and #30 (not a sub-issue).
    gh.find(8).state = "CLOSED";
    gh.find(8).labels.push(LABELS.answered);
    await poll(factory);
    end(7, { kind: "questions", issues: [8, 9, 30] });
    await poll(factory);
    await poll(factory);
    expect(gh.find(7).labels).toEqual([LABELS.spec, LABELS.blocked]);
    expect(gh.find(7).comments).toHaveLength(1);
    expect(gh.find(7).comments[0]).toContain("QUESTIONS: #8, #9, #30");
    expect(gh.find(7).comments[0]).toMatch(/#9, #30 .*n't question sub-issues of #7/);
    expect(requests).toHaveLength(1);
  });

  it("a question the owner answered while the spec run was still going doesn't block it: the next run gets its answer", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.spec])]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    // shipit opens #8; the owner answers it before the run ends, and a poll closes it.
    gh.issues.push(issue(8, [LABELS.question, LABELS.answered], { parent: 7 }));
    await poll(factory);
    expect(gh.find(8).state).toBe("CLOSED");
    end(7, { kind: "questions", issues: [8] });
    await poll(factory);
    expect(gh.find(7).labels).toEqual([LABELS.spec, LABELS.building]);
    expect(requests.map((r) => r.prompt.split("\n").at(-1))).toEqual([expect.stringMatching(/^Labels:/), "Answers: #8"]);
  });

  it("F3.1: a request ending too big becomes a spec, and the next poll runs /shipit spec on it", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.request])]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    end(7, { kind: "blocked", line: "BLOCKED: too big, 3 outcomes (a, b, c); run /shipit #7" });
    await poll(factory);
    expect(gh.find(7).labels).toEqual([LABELS.spec, LABELS.building]);
    expect(requests.map((r) => r.prompt.split("\n")[0])).toEqual(["/buildit #7", "/shipit spec #7"]);
  });

  it("blocks a spec run that ends with a report its stage doesn't expect, so it isn't claimed again", async () => {
    for (const result of [{ kind: "blocked", line: "BLOCKED: no network" }, { kind: "done", prUrl: "https://github.com/acme/widget/pull/3" }] as RunResult[]) {
      const gh = memoryGitHub([issue(7, [LABELS.spec])]);
      const { d, requests, end } = deps(gh.github);
      d.warn = () => {};
      const factory = createFactory(config(), d);
      await poll(factory);
      end(7, result);
      await poll(factory);
      await poll(factory);
      expect(gh.find(7).labels, result.kind).toEqual([LABELS.spec, LABELS.blocked]);
      expect(gh.find(7).comments, result.kind).toHaveLength(1);
      expect(requests, result.kind).toHaveLength(1);
    }
  });

  it("blocks a ready issue or request whose run ends QUESTIONS, which only a spec expects, quoting the line", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.ready]), issue(8, [LABELS.request])]);
    const { d, end } = deps(gh.github);
    d.warn = () => {};
    const factory = createFactory(config(), d);
    await poll(factory);
    end(7, { kind: "questions", issues: [20] });
    end(8, { kind: "questions", issues: [21] });
    await poll(factory);
    expect(gh.find(7).labels).toEqual([LABELS.blocked]);
    expect(gh.find(8).labels).toEqual([LABELS.request, LABELS.blocked]);
    expect(gh.find(7).comments.join("\n")).toContain("QUESTIONS: #20");
  });
});

describe("resume a stage (F2.3)", () => {
  it("F2.3: runs a spec left building again on the first poll with its stage's prompt and Answers line, labels unchanged", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.spec, LABELS.building]), issue(8, [LABELS.question, LABELS.answered], { parent: 7, state: "CLOSED" })]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(), d));
    expect(requests).toHaveLength(1);
    expect(requests[0]!.prompt).toBe(
      `/shipit spec #7\n\n${ORCHESTRATOR_SENTENCE} ${SHIPIT_LINE}\nLabels: ready=${LABELS.ready} question=${LABELS.question}\nAnswers: #8`,
    );
    expect(gh.find(7).labels).toEqual([LABELS.spec, LABELS.building]);
  });
});

describe("when GitHub fails or lags", () => {
  it("rule 7: a question whose sub-issue link failed is found and linked on the retry, not created again", async () => {
    const gh = memoryGitHub([issue(10, [LABELS.request])]);
    const { d, end } = deps(gh.github);
    const warnings: string[] = [];
    d.warn = (line) => { warnings.push(line); };
    const factory = createFactory(config(), d);
    await poll(factory);
    end(10, unclear("Given a, when b, then c"));
    gh.fail.add("addSubIssue");
    await poll(factory);
    expect(gh.created).toHaveLength(1);
    expect(gh.find(10).labels).toEqual([LABELS.request, LABELS.building]);
    expect(warnings.join("\n")).toMatch(/#10/);
    gh.fail.delete("addSubIssue");
    await poll(factory);
    expect(gh.created).toHaveLength(1);
    expect(gh.issues.filter((i) => i.parent === 10).map((i) => i.number)).toEqual([11]);
    expect(gh.find(10).labels).toEqual([LABELS.request]);
  });

  it("one ended run's GitHub failure doesn't stop the others being finished, or the poll's claims", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.spec]), issue(8, [LABELS.ready]), issue(9, [LABELS.ready], { createdAt: "2026-12-10T00:00:00Z" })]);
    const { d, requests, end } = deps(gh.github);
    d.warn = () => {};
    const factory = createFactory(config(2), d);
    await poll(factory);
    end(7, { kind: "questions", issues: [20] });
    end(8, { kind: "done", prUrl: "https://github.com/acme/widget/pull/8" });
    gh.fail.add("subIssues 7");
    await poll(factory);
    expect(gh.find(8).labels).toEqual([LABELS.inReview]);
    expect(gh.find(7).labels).toEqual([LABELS.spec, LABELS.building]);
    // #8's slot went to #9 in the same poll; #7 keeps its slot until it can be finished.
    expect(requests.map((r) => r.issue)).toEqual([7, 8, 9]);
  });

  it("claims a spec the factory just labelled even when the events feed doesn't show that label yet, without an untrusted comment", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.request])]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    gh.find(7).actors[LABELS.spec] = null;
    end(7, { kind: "blocked", line: "BLOCKED: too big, 2 outcomes (a, b); run /shipit #7" });
    await poll(factory);
    expect(requests.map((r) => r.prompt.split("\n")[0])).toEqual(["/buildit #7", "/shipit spec #7"]);
    expect(gh.find(7).comments).toEqual([]);
  });

  it("F9: a spec label the factory added, then re-added by a read-only user, isn't acted on: the latest actor decides", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.request])]);
    const { d, requests, end } = deps(gh.github);
    const factory = createFactory(config(), d);
    await poll(factory);
    // The feed already shows mallory as the latest to add spec (the owner removed it; mallory put it back).
    gh.find(7).actors[LABELS.spec] = "mallory";
    end(7, { kind: "blocked", line: "BLOCKED: too big, 2 outcomes (a, b); run /shipit #7" });
    await poll(factory);
    expect(requests).toHaveLength(1);
    expect(gh.find(7).comments.filter((c) => c.includes(UNTRUSTED_MARKER))).toHaveLength(1);
  });

  it("F9: the factory's own spec label stands in for a missing actor only for a short while, not after slots were busy for long", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const gh = memoryGitHub([issue(7, [LABELS.request]), issue(8, [LABELS.ready], { createdAt: "2026-11-01T00:00:00Z" })]);
      const { d, requests, end } = deps(gh.github);
      const factory = createFactory(config(2), d);
      await poll(factory); // #8 and #7 run
      // The owner later removes spec and mallory adds it back; the feed shows no actor for it yet.
      gh.find(7).actors[LABELS.spec] = null;
      end(7, { kind: "blocked", line: "BLOCKED: too big, 2 outcomes (a, b); run /shipit #7" });
      d.startRun = (req) => { requests.push(req); return { result: new Promise<RunResult>(() => {}), logFile: "/logs/x.jsonl", stop() {} }; };
      // #7 moves to spec; the slot it freed is taken by a ready issue that arrives first, so #7 waits.
      gh.issues.push(issue(9, [LABELS.ready], { createdAt: "2026-11-02T00:00:00Z" }));
      await poll(factory);
      expect(requests.map((r) => r.issue)).toEqual([8, 7, 9]);
      vi.setSystemTime(Date.now() + 10 * 60_000);
      end(8, { kind: "done", prUrl: "https://github.com/acme/widget/pull/8" });
      await poll(factory);
      expect(requests.map((r) => r.issue)).toEqual([8, 7, 9]);
      expect(gh.find(7).comments.filter((c) => c.includes(UNTRUSTED_MARKER))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("F9: a spec label nobody visible added (not the factory this run) still gets the untrusted comment", async () => {
    const gh = memoryGitHub([issue(7, [LABELS.spec], { actors: { [LABELS.spec]: null } })]);
    const { d, requests } = deps(gh.github);
    await poll(createFactory(config(), d));
    expect(requests).toEqual([]);
    expect(gh.find(7).comments.filter((c) => c.includes(UNTRUSTED_MARKER))).toHaveLength(1);
  });
});
