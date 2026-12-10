# Factory intake, questions and approvals

- Status: approved (2026-12-10)
- Tracker: #41
- Areas: `factory/src/` (`config.ts`, `github.ts`, `runner.ts`, `queue.ts`, `resume.ts`, `blocked.ts`, `repoHealth.ts`, `poll.ts`, `status.ts`, `cli.ts`, NEW `stages.ts`, `intake.ts`, `unblock.ts`, `trust.ts`), `skills/shipkit/` (`SKILL.md`, `spec.md`, `plan.md`, `init.md`, `templates/sdlc-conventions.md`), `skills/buildkit/SKILL.md`, `docs/conventions/ai-sdlc.md`, `README.md`
- Cost: $unknown · model opus · review opus · generated 2026-12-10
- Part 2 of 3. Part 1 ([factory-loop](2026-12-10-factory-loop.md)) builds `ready` issues; ids written **P1-F…** refer to its flows. Part 3 is the UI: it applies every label here with a button and draws the stages as a graph.

## Problem

Part 1 only builds issues that are already one PR with clear criteria, and a human has to write them. Anything bigger still needs a person in a terminal running `/shipkit`: answering its interview, approving the spec and plan in chat, and dispatching slices. Shipkit can't run unattended: its interview and gates ask the human in the session (`skills/shipkit/spec.md` steps 2 and 11, `plan.md` § Gate). Only buildkit has an unattended mode (P1-F7, `skills/buildkit/SKILL.md` § Under an orchestrator). Part 1 also never makes a waiting slice ready when its blockers close.

## The stages

Label names below are the role names from `shipit.yml` § `labels` (for example `approved` is `factory:approved` by default).

A request is an issue. Its **stage** is one label (`request`, `spec`, `plan`, `tracking`), and the factory moves it forward. **Gates** are labels the owner (or a collaborator) adds: `answered`, `approved`, `changesRequested`.

**Rules that hold in every stage:**
1. **Open question** means an open sub-issue with the `question` label. Nothing else counts.
2. **Runnable** means: exactly one of `ready`, `request`, `spec`, `plan`, `tracking`, and it isn't `tracking` (a tracking parent has no run); no `building`; no `blocked`; for `request`, `spec` and `plan`, no open question; for `spec` and `plan`, either no `awaitingApproval`, or `awaitingApproval` with `changesRequested`.
3. **Claim** adds `building` and keeps the stage label. Runnable issues share part 1's queue and concurrency limit, oldest issue first. Only resume (P1-F3.4) claims an issue that already has `building`.
4. **Conflicting labels:** an issue with more than one of `ready`, `request`, `spec`, `plan`, `tracking` isn't runnable and gets one comment marked `<!-- shipit-factory:conflict -->` naming the labels.
5. **Gates:** on an issue with `awaitingApproval`, `changesRequested` wins over `approved`, and the factory removes `approved` in the same relabel. When the factory adds `awaitingApproval`, it removes any `approved` and `changesRequested` in the same relabel, so only a gate added after the document was posted counts.
6. **Endings:** each run has a list of expected report lines (the table). Any other ending, including `BLOCKED:`, makes the factory add `blocked`, remove `building` and `awaitingApproval`, and post one comment with the line and how to retry (remove `blocked`). Every ending other than `AWAITING_APPROVAL` removes `awaitingApproval`. The exception is a run that answered a gate (an approved plan's run, or a revise): it keeps `awaitingApproval` and its gate label when it ends any other way or fails (F7.5, F7.6), and a revise also keeps them when it ends `QUESTIONS:` (F6.5), so the next run answers the same gate.
7. **No duplicates:** the factory and the skills check for an existing sub-issue before creating one. The factory's own question (F3.2) carries `<!-- shipit-factory:question -->`; shipkit's questions and slices are matched by title. Creating comes before relabelling, so a retry after a crash finds what was already created.

```mermaid
flowchart LR
  R[request] -->|/buildkit size check| D{fits one PR?}
  D -- DONE --> IR[in-review · part 1]
  D -- too big --> S[spec]
  D -- criteria unclear --> Q1[question] -->|answered| R
  S -->|/shipkit spec| QS[questions] -->|all answered| S
  S --> AA[awaiting-approval]
  AA -->|approved| P[plan]
  AA -->|changes-requested| S
  P -->|/shipkit plan| PA[awaiting-approval]
  PA -->|approved| T[tracking: sub-issues; unblocked ones ready]
  PA -->|changes-requested| P
  T -->|a blocker closes| T
  T -->|all sub-issues closed| C[closed]
```

| Stage on the parent | Run (when runnable) | Expected endings → factory writes |
|---|---|---|
| `request` | `/buildkit #<n>` | `DONE: PR` → `inReview`, removes `request`. `BLOCKED: too big…` → stage `spec`. `BLOCKED: criteria unclear; proposed: …` → one `question` sub-issue |
| `spec` | `/shipkit spec #<n>` | `QUESTIONS: …` → nothing more. `AWAITING_APPROVAL: spec …` → `awaitingApproval` |
| `spec` + `awaitingApproval` + `approved` | none, no slot | stage `plan`; removes `awaitingApproval`, `approved` |
| `plan` | `/shipkit plan #<n>` with `The owner approved the spec.` | `QUESTIONS: …` → nothing more. `AWAITING_APPROVAL: plan …` → `awaitingApproval` |
| `plan` + `awaitingApproval` + `approved` | `/shipkit plan #<n>` with `The owner approved the plan.` | `TRACKED: …` → stage `tracking`; removes `awaitingApproval`, `approved` |
| `spec` or `plan` + `awaitingApproval` + `changesRequested` | the stage's run, with the `Revise:` line (F6.1) | removes `changesRequested`, then as for that stage; but `QUESTIONS: …` → keeps `awaitingApproval` and `changesRequested` (F6.5) |

Every ending not listed for its row follows rule 6.

## Flows

### F1: Submit a request
`Owner runs shipit-factory request → sees a new issue with the request label, which the factory picks up`

- F1.1: Given a watched repo, when the owner runs `shipit-factory request --repo <owner/name> --title "<t>" "<text>"`, then an issue titled `<t>` exists in that repo with the `request` label, a body holding `<text>` under `## Request`, and the command prints its URL.
- F1.2: Given `--build-model <m>`, when the request is created, then its body also has the line `Models: build <m>` (P1-F1.4).
- F1.3: Given a repo not listed in `shipit.yml`, or one whose state isn't `watching`, when `shipit-factory request` runs, then it creates nothing, exits non-zero and says why.

### F2: A small request builds straight away
`Owner submits a request that fits one PR → it's built like a ready issue`

- F2.1: Given a runnable issue labelled `request` and a free slot, when a poll runs, then it is claimed (`building` added, `request` kept) and `/buildkit #<n>` runs as in P1-F1.2–F1.4, taking its turn in the shared oldest-first queue.
- F2.2: Given a `request` run that ends `DONE: PR <url>`, when it finishes, then the issue has `inReview` and no longer has `request` or `building`.
- F2.3 (added at planning): Given an issue with `building` and a stage label (`request`, `spec` or `plan`) and no live run when the factory starts, when the first poll runs, then it runs again (P1-F3.4) with the prompt its stage and labels give (including `Answers:`, approval and `Revise:` lines).

### F3: A big request becomes a feature with questions
`Owner submits a request bigger than one PR → the factory opens question issues, each with a recommended answer`

- F3.1: Given a `request` run that ends `BLOCKED: too big…`, when it finishes, then the issue has `spec` and no longer has `request`, `building` or `blocked`.
- F3.2: Given a `request` run that ends `BLOCKED: criteria unclear; proposed: <text>`, when it finishes, then exactly one open sub-issue of the request has the `question` label and the marker `<!-- shipit-factory:question -->`, with `<text>` in its body and a request to confirm or correct it in a comment (an existing one is reused, rule 7); the request keeps `request` and loses `building`.
- F3.3: Given a runnable issue labelled `spec`, when a poll runs with a free slot, then `claude` runs in its worktree with the prompt `/shipkit spec #<n>`, the shared orchestrator sentence, the shipkit line and the label line (§ Approach).
- F3.4: Given that run ends `QUESTIONS: #a, #b`, when it finishes, then the issue keeps `spec`, loses `building`, and `#a` and `#b` are open sub-issues of it, each labelled `question`.
- F3.5: Given an issue in `request`, `spec` or `plan` with an open question, when a poll runs, then the issue isn't claimed.

### F4: Answering questions moves the feature on
`Owner answers each question in a comment and adds answered → the next poll continues where it stopped`

- F4.1: Given an open question that gains `answered` from a trusted user (F9), when a poll runs, then the factory closes it.
- F4.2: Given an issue in `request`, `spec` or `plan` with no open question and at least one closed `question` sub-issue, when a poll runs with a free slot, then it runs again as in F2.1, F3.3 or F5.3, with the line `Answers: #a, #b` naming them.
- F4.3: Given `/buildkit #<n>` run under the orchestrator with `Answers: #a`, when it checks the outcome, then it takes the criteria confirmed or corrected in `#a`'s comments as the item's confirmed criteria, and doesn't end `BLOCKED: criteria unclear` for them again.

Answering is a label, not just closing the issue, because the owner asked for every step to be label-driven: part 3's buttons and the trust check (F8) then work the same way for answers as for approvals.

### F5: Approvals move a feature from spec to plan to sub-issues
`Owner adds approved at each gate → the factory writes the plan, then creates the sub-issues, and the ready ones start building`

- F5.1: Given a `spec` or `plan` run that ends `AWAITING_APPROVAL: <spec|plan> <path>; PR <url>`, when it finishes, then the issue has `awaitingApproval`, loses `building`, `approved` and `changesRequested`, and gets one comment linking the PR and the path. That comment carries the marker `<!-- shipit-factory:awaiting -->`.
- F5.2: Given an issue with `spec`, `awaitingApproval` and `approved`, when a poll runs, then it has `plan` and no longer has `spec`, `awaitingApproval` or `approved`, without any run.
- F5.3: Given a runnable issue labelled `plan`, when a poll runs with a free slot, then `claude` runs `/shipkit plan #<n>` with the orchestrator, shipkit and label lines and `The owner approved the spec.`
- F5.4: Given an issue with `plan`, `awaitingApproval` and `approved`, when a poll runs with a free slot, then `claude` runs `/shipkit plan #<n>` with those lines and `The owner approved the plan.`
- F5.5: Given that run ends `TRACKED: #a, #b, …`, when it finishes, then the issue has `tracking` and no longer has `plan`, `awaitingApproval`, `approved` or `building`.

### F6: Asking for changes at a gate
`Owner comments what to change and adds changes-requested → the factory revises the spec or plan and asks for approval again`

- F6.1: Given an issue with `awaitingApproval` and `changesRequested`, when a poll runs with a free slot, then the stage's run starts with the line `Revise: address the comments on #<n> and on <PR url> made after the latest comment marked <!-- shipit-factory:awaiting -->`.
- F6.2: Given that run, when it reports, then `changesRequested` is removed and the report is handled as for the stage (rules 5 and 6), except as F6.5 and F7.6 say. A run interrupted before reporting keeps `changesRequested`, so a resume (P1-F3.4) runs it with the `Revise:` line again.
- F6.3: Given an issue with `awaitingApproval`, `approved` and `changesRequested`, when a poll runs, then `approved` is removed and the issue is revised as in F6.1, not advanced.
- F6.4 (added 2026-12-10, owner decision): Given `/shipkit spec #<n>` or `/shipkit plan #<n>` under the orchestrator with a `Revise:` line, when it runs, then it edits the existing draft on the same PR to address each of those comments, posts one comment on the PR summarising what changed per comment, and ends `AWAITING_APPROVAL: <spec|plan> <path>; PR <url>`.
- F6.5 (added 2026-12-10, owner decision): Given a revise run (F6.1) that ends `QUESTIONS: #a, …`, when it finishes, then the issue loses `building` and keeps `awaitingApproval` and `changesRequested`; it isn't claimed while any of those questions is open (rules 1 and 2), and once they are answered the next run carries both the `Revise:` line and `Answers: #a, …`, so the round's review comments aren't lost.

### F7: A failed stage can be retried
`A stage run fails → the issue is blocked; the owner removes blocked → the same stage runs again`

- F7.1: Given a `request`, `spec` or `plan` run whose ending isn't listed for its row (including any `BLOCKED:` other than too big and criteria unclear), or that fails as in P1-F2.2–F2.3, when it finishes, then the issue keeps its stage label, loses `building` and `awaitingApproval` (an approved plan's run and a revise keep it: F7.5, F7.6), has `blocked`, and gets one comment quoting the ending and saying to remove `blocked` to retry.
- F7.2: Given an issue with a stage label and `blocked`, when a poll runs, then it isn't runnable.
- F7.3: Given that issue, when a trusted user removes `blocked`, then the next poll with a free slot runs the same stage again.
- F7.4: Given an issue with more than one of `ready`, `request`, `spec`, `plan`, `tracking`, when a poll runs, then it isn't claimed and gets one comment (rule 4).
- F7.5 (added 2026-12-10, owner decision): Given a run of `plan` + `awaitingApproval` + `approved` (F5.4) whose ending isn't `TRACKED:`, or that fails as in P1-F2.2–F2.3, when it finishes, then the issue keeps `plan`, `awaitingApproval` and `approved`, loses `building`, has `blocked`, and its comment says the retry runs the approved plan again; once a trusted user removes `blocked`, the next run carries `The owner approved the plan.`, not a redraft. A tracking run that failed partway may already have created slices; a redraft would create renamed duplicates, and the leftovers would stop the parent closing (F8.3). The retry reuses them (rule 7).
- F7.6 (added 2026-12-10, owner decision): Given a revise run (F6.1) whose ending isn't listed for its stage, or that fails as in P1-F2.2–F2.3, when it finishes, then the issue keeps `awaitingApproval` and `changesRequested`, loses `building` and has `blocked`; once a trusted user removes `blocked`, the next run revises the same draft with the `Revise:` line.

### F8: Waiting slices start when their blockers close
`A slice's blockers merge → the slice gets ready and part 1 builds it`

- F8.1: Given an open sub-issue of a `tracking` issue whose body has the marker `<!-- shipit-factory:slice -->` and a line `Blocked by: #a, #b`, with no factory label, when a poll runs and `#a` and `#b` are closed (read from the parent's sub-issues), then it gains `ready`.
- F8.2: Given the same sub-issue while any blocker is still open, when a poll runs, then its labels are unchanged.
- F8.4 (added at planning): Given an issue labelled `tracking`, when a poll runs with a free slot, then it is never claimed and no `claude` starts for it.
- F8.3: Given a `tracking` issue whose sub-issues are all closed, when a poll runs, then it is closed with a comment listing them, and its worktree is removed as in P1-F4.

### F9: Only collaborators steer the factory
`Someone without write access adds a factory label → the factory ignores it and says so once`

The threat: users with only `triage` access can label issues, and issue templates can add labels on their own. Both would start runs on the owner's machine.

- F9.1: Given the factory is about to act on a label it doesn't itself add (`ready`, `request`, `spec`, `plan`, `answered`, `approved`, `changesRequested`, or the removal of `blocked`), when the latest actor of that label event has a permission below `write`, then the factory takes no action for it.
- F9.2: Given the factory ignores a label as in F9.1, then the issue gets one comment, carrying the marker `<!-- shipit-factory:untrusted-label -->`, naming the label and saying a collaborator with write access must add it.
- F9.3: Given the same label added by a user with `write`, `maintain` or `admin`, when a poll runs, then the factory acts on it as the other flows say.

### F10: Shipkit runs unattended under an orchestrator
`The factory runs /shipkit spec or plan → shipkit never asks in the session; it writes questions and drafts to GitHub and ends with one report line`

- F10.1: Given `/shipkit spec #<n>` or `/shipkit plan #<n>` under the orchestrator with open decisions, when it reaches them, then shipkit opens one sub-issue of `#<n>` per decision that has no open sub-issue with the same title yet, with the question label named in the prompt, each holding the decision, why it matters and a recommended answer in the `ask` skill's format ([skills/ask/SKILL.md](../../skills/ask/SKILL.md)). It writes no new document and ends `QUESTIONS: #a, #b`.
- F10.2: Given `/shipkit spec #<n>` under the orchestrator with no open decisions (with or without `Answers:`), when it runs, then it writes the spec with `Status: draft`, opens or updates one draft PR for the feature whose body says `Refs #<n>` (never a closing keyword), and ends `AWAITING_APPROVAL: spec <path>; PR <url>`.
- F10.3: Given `/shipkit plan #<n>` under the orchestrator with `The owner approved the spec.` and no plan approval, when it runs, then it sets the spec to `Status: approved (<date>)`, writes the plan with `Status: draft` to the same PR, creates no tracker items, and ends `AWAITING_APPROVAL: plan <path>; PR <url>`.
- F10.4: Given `/shipkit plan #<n>` under the orchestrator with `The owner approved the plan.`, when it runs, then it sets the plan to `Status: approved (<date>)`, tracks it as plan.md § Track says, skipping slices that already have a sub-issue with the same title (adding the marker `<!-- shipit-factory:slice -->` to each slice body and using the ready label named in the prompt), and ends `TRACKED: #a, #b, …`.
- F10.5: Given any shipkit run under the orchestrator, when it would ask the human a question, then it asks it as in F10.1 and ends `QUESTIONS:`. It ends `BLOCKED: <reason>` only for something a question can't fix (a missing tool, a failed command).

### F11: Shipkit leaves slices to the factory in a watched repo
`Someone runs /shipkit in a repo the factory builds → shipkit labels slices ready but doesn't build them itself`

- F11.1: Given a repo whose SDLC doc has a `Builder` row set to `shipit factory`, when `/shipkit` reaches Dispatch, then it starts no slice agents, and its state report says the factory builds ready slices.
- F11.2: Given `/shipkit init` in any repo, when the conventions doc is written, then it has a `Builder` row (`shipit factory` or `shipkit`), asked as one more wizard question.

### F12: See each feature's stage
`Owner runs shipit-factory status → sees each request and feature with its stage and what it waits for`

- F12.1: Given a running factory, when `shipit-factory status` runs, then per repo it also lists each issue labelled `request`, `spec`, `plan` or `tracking` with its stage and what it waits for: `questions #a, #b`, `your approval (spec|plan)`, `blocked`, `a free slot`, `running`, or `slices #a…` with how many are closed.

**How the skill criteria are proven** (F4.3, F10, F11): the factory's harness uses a fake `claude`, so these are proven like P1-F7: a content test per criterion in `test/` (the rule and each report line are in the skill text) and an eval case per report line (`evals/unattended-shipkit-questions/`, `-spec-draft/`, `-plan-tracked/`) that runs the real skill on a fixture repo.

## Approach

Each stage is a short headless run of an existing skill, the same way part 1 runs `/buildkit`. The factory owns only labels and the stage table; buildkit and shipkit do the thinking and write the questions, docs and sub-issues. Stage runs reuse part 1's runner, queue, concurrency limit, timeout, failure handling and resume, with three changes: the prompt is passed in rather than fixed to `/buildkit`, the report parser knows the new endings, and resume restarts a `building` issue with its stage's run. The parent's worktree (`issue-<n>`, P1-F1.2) carries the feature's docs branch from stage to stage, and is removed when the parent closes (F8.3). The docs PR uses `Refs #<n>` so merging it never closes the parent; the owner merges it whenever they like, since each slice's sub-issue body holds everything the slice needs.

Rejected:
- **One long `/shipkit` session per feature** that waits for answers: questions can take days, and a run can't wait, survive a restart, or stay cheap.
- **Factory-side triage and analysis** (its own API calls): a second copy of the process to keep in step with the skills.
- **A separate triage run**: buildkit's size check (P1-F7.1–F7.2) already answers "one PR or not" in one short run.
- **Approval by PR review state**: GitHub doesn't let you approve your own PR, and the owner's own account opens these PRs.
- **Separate `spec-approved` and `plan-approved` labels**: the stage label already says which document is being approved, and part 3 needs one fewer button.

```yaml
# shipit.yml (CHANGED): new label roles, all optional; these are the defaults
labels:
  request: factory:request
  spec: factory:spec
  plan: factory:plan
  tracking: factory:tracking
  question: factory:question
  answered: factory:answered
  awaitingApproval: factory:awaiting-approval
  approved: factory:approved
  changesRequested: factory:changes-requested
```

`repoHealth.ts` checks and `shipit-factory labels` creates all of them.

```ts
// factory/src/runner.ts (CHANGED): one parser and one prompt path for every run
interface RunRequest { repo: string; issue: number; worktree: string; prompt: string }   // prompt replaces the fixed /buildkit line
type RunResult =
  | { kind: "done"; prUrl: string }
  | { kind: "blocked"; line: string }                     // includes "too big" and "criteria unclear"; stages.ts reads the line
  | { kind: "questions"; issues: number[] }
  | { kind: "awaitingApproval"; doc: "spec" | "plan"; path: string; prUrl: string }
  | { kind: "tracked"; issues: number[] }
  | { kind: "failed"; exitCode: number | null; tail: string[] }
  | { kind: "timedOut"; minutes: number };

// factory/src/stages.ts (NEW): the stage table as data, and the prompt for each stage
type Stage = "request" | "spec" | "plan" | "tracking";
function stageOf(labels: string[], cfg: FactoryConfig): Stage | null;
function promptFor(stage: Stage, issue: number, opts: { answers: number[]; approved: "spec" | "plan" | null; revise: string | null }, cfg: FactoryConfig): string;
function onReport(stage: Stage, result: RunResult): { add: string[]; remove: string[]; createQuestion?: string };

// factory/src/github.ts (CHANGED)
interface GitHub {
  // …part 1…
  createIssue(repo: string, title: string, body: string, labels: string[], parent?: number): Promise<{ number: number; url: string }>;
  subIssues(repo: string, parent: number): Promise<{ number: number; state: "OPEN" | "CLOSED"; labels: string[]; body: string }[]>;
  closeIssue(repo: string, issue: number, comment?: string): Promise<void>;
  labelActor(repo: string, issue: number, label: string): Promise<string | null>;   // actor of the latest labeled (or unlabeled, for blocked) event
  permission(repo: string, user: string): Promise<"admin" | "maintain" | "write" | "triage" | "read" | "none">;
}

// factory/src/trust.ts (NEW): checked only when the factory is about to act on a label (F9), cached per poll
function trusted(gh: GitHub, repo: string, issue: number, label: string): Promise<boolean>;

// factory/src/unblock.ts (NEW): F8, from each tracking parent's subIssues()
// factory/src/intake.ts (NEW): builds and creates a request issue; part 3's UI calls it too, so it isn't inlined in cli.ts
// shipit-factory request --repo <owner/name> --title <t> [--build-model <m>] [--config <path>] "<text>"
```

**Prompt lines.** Every run starts with the shared orchestrator sentence from part 1: `You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.` Buildkit runs keep part 1's follow-on line. Shipkit runs get instead: `You are in an isolated worktree for this feature. Write questions and drafts to GitHub as your Under an orchestrator section says, and end with exactly one report line.` Every run also gets the label line, for example `Labels: ready=factory:ready question=factory:question`, so the skills use the names from `shipit.yml` (part 1's F5.4 check keeps `ready` and `blocked` in step with the SDLC doc).

**Skill changes.**
- **Shipkit** (`SKILL.md`, `spec.md`, `plan.md`): an **Under an orchestrator** section, keyed on the shared sentence, mapping each stop that would ask the human to GitHub and one report line (F10). Shipkit sets `Status: approved` only when the prompt carries the matching approval line.
- **Buildkit** (`SKILL.md`): under an orchestrator, `Answers: #a` sub-issues hold confirmed criteria (F4.3).
- **Builder rule** (`templates/sdlc-conventions.md`, `init.md`, `docs/conventions/ai-sdlc.md`): a `Builder` row. This repo's is `shipit factory`.

## Out of scope

- The UI, its buttons and the graph (part 3). Here, labels are added by hand.
- Release and retro: the owner still runs `/shipkit release` and `/shipkit retro`.
- Requests that span several repos (shipkit's workspace mode).
- Merging anything, including the docs PR.
- Reading answers from anywhere but the question sub-issues' comments.

## Open questions

None. The seven decisions from 2026-12-10 are in the flows: request issues (F1), triage by buildkit's size check (F2, F3.1–F3.2), one sub-issue per question (F3.4, F10.1), one docs PR per feature with label approvals (F5, F10.2–F10.3), unblocking (F8), collaborators only (F9), shipkit leaves slices to the factory (F11).

## Release notes

New: hand the factory a request of any size with `shipit-factory request`. Small ones become PRs. Big ones become question issues, then a spec and plan you approve with a label, then sub-issues that build as their blockers merge. The factory only acts on labels added by repo collaborators.
