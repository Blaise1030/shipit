# Factory intake, questions and approvals: slice plan

- Status: approved (2026-12-10)
- Spec: [docs/specs/2026-12-10-factory-intake.md](../specs/2026-12-10-factory-intake.md)
- Parent: #41
- Cost: $unknown · model opus · review opus · generated 2026-12-10

```mermaid
flowchart LR
  S1[1 · Collaborators only]
  S2[2 · Request → issue → PR]
  S3[3 · Buildkit reads answers]
  S4[4 · Shipkit unattended]
  S5[5 · Builder rule]
  S6[6 · Big request → questions]
  S7[7 · Waiting slices start]
  S8[8 · Stages in status]
  S9[9 · Approvals + changes]
  S10[10 · Failed-stage retry]
  S1 --> S2
  S2 --> S6
  S6 --> S7
  S6 --> S8
  S6 --> S9
  S9 --> S10
```

Waves (each slice waits for its dependencies to merge, per `branching.md`): **1, 3, 4, 5** → **2** → **6** → **7, 8, 9** → **10**.

No slice 0: part 1's harness (`factory/e2e/harness/`) exists. Slice 1 (trust) goes first so no new label can start runs before the collaborator check exists. **Rebase hotspots:** `factory/src/poll.ts`, `stages.ts`, and `docs/conventions/ai-sdlc.md` (slices 2 and 5). **Every slice touching `factory/`** runs `/security-review` before ready-for-review. Skill slices (3, 4, 5) prove behaviour with content tests plus eval cases, as part 1's slice 2 did.

## Slice 1: Only collaborators steer the factory

- Tracker: #42
- Depends on: none
- Flow: Someone without write access adds a factory label → the factory ignores it and says so once
- Acceptance criteria:
  - F9.1: Given the factory is about to act on a label it doesn't itself add (`ready`, `request`, `spec`, `plan`, `answered`, `approved`, `changesRequested`, or the removal of `blocked`), when the latest actor of that label event has a permission below `write`, then the factory takes no action for it.
  - F9.2: Given the factory ignores a label as in F9.1, then the issue gets one comment, carrying the marker `<!-- shipit-factory:untrusted-label -->`, naming the label and saying a collaborator with write access must add it.
  - F9.3: Given the same label added by a user with `write`, `maintain` or `admin`, when a poll runs, then the factory acts on it as the other flows say.
- End-to-end test: factory/e2e/trust.e2e.test.ts: fake gh reports `factory:ready` on #7 added by `mallory` (read) and on #8 by `owner` (admin) → poll claims only #8; #7 gets one marked comment across two polls
- Unit tests: F9.1, F9.2, F9.3, one each
- Touches: factory/src/{trust,github,queue,poll}.ts, README.md (trust model)
- Builds: `GitHub.labelActor`, `GitHub.permission`, `trusted()` applied to `ready` now; `permission` cached per user for 10 minutes and `labelActor` read only when the factory is about to act. Estimate: one events read per acted-on label plus one permission read per new user per 10 minutes, well under `gh`'s 5,000 calls an hour
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: gate labels from later slices: each calls `trusted()` in its own slice
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 2: A request becomes an issue and, if small, a PR (walking skeleton)

- Tracker: #43
- Depends on: 1
- Flow: Owner runs shipit-factory request → sees a new issue with the request label, which the factory picks up · Owner submits a request that fits one PR → it's built like a ready issue
- Acceptance criteria:
  - F1.1: Given a watched repo, when the owner runs `shipit-factory request --repo <owner/name> --title "<t>" "<text>"`, then an issue titled `<t>` exists in that repo with the `request` label, a body holding `<text>` under `## Request`, and the command prints its URL.
  - F1.2: Given `--build-model <m>`, when the request is created, then its body also has the line `Models: build <m>` (P1-F1.4).
  - F1.3: Given a repo not listed in `shipit.yml`, or one whose state isn't `watching`, when `shipit-factory request` runs, then it creates nothing, exits non-zero and says why.
  - F2.1: Given a runnable issue labelled `request` and a free slot, when a poll runs, then it is claimed (`building` added, `request` kept) and `/buildkit #<n>` runs as in P1-F1.2–F1.4, taking its turn in the shared oldest-first queue.
  - F2.2: Given a `request` run that ends `DONE: PR <url>`, when it finishes, then the issue has `inReview` and no longer has `request` or `building`.
  - F7.4: Given an issue with more than one of `ready`, `request`, `spec`, `plan`, `tracking`, when a poll runs, then it isn't claimed and gets one comment (rule 4).
- End-to-end test: factory/e2e/request.e2e.test.ts: `shipit-factory request --repo … --title T --build-model haiku "text"` → fake gh has #7 with `factory:request`, `## Request`, `Models: build haiku` → `start --max-polls 1`, fake claude ends `DONE: PR …/8` → #7 has `factory:in-review`, not `request`/`building`; prompt starts `/buildkit #7`; an unwatched repo → exit non-zero, no issue; #9 with both `ready` and `request` → not claimed, one marked comment
- Unit tests: F1.1, F1.2, F1.3, F2.1, F2.2, F7.4, one each
- Touches: factory/src/{config,runner,queue,poll,blocked,stages,intake,cli,repoHealth,github}.ts, README.md (request), docs/conventions/ai-sdlc.md (Labels row)
- Builds: every new label role in `shipit.yml` at once, so later slices don't each rebase `config.ts` and `repoHealth.ts`; `RunRequest.prompt`; `stages.ts` (`stageOf`, `promptFor`, `onReport` for the `request` row's `DONE`); `intake.ts` (part 3's UI calls it); `shipit-factory request`; `GitHub.createIssue`; rule 4 (conflicting labels); `trusted()` on `request`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: too big / criteria unclear (6); Unexpected endings follow part 1's blocked handling until slice 9
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 3: Buildkit reads answered questions as confirmed criteria

- Tracker: #44
- Depends on: none
- Flow: Owner answers each question in a comment and adds answered → the next poll continues where it stopped
- Acceptance criteria:
  - F4.3: Given `/buildkit #<n>` run under the orchestrator with `Answers: #a`, when it checks the outcome, then it takes the criteria confirmed or corrected in `#a`'s comments as the item's confirmed criteria, and doesn't end `BLOCKED: criteria unclear` for them again.
- End-to-end test: evals/unattended-answers/: fixture repo with issue 12 (vague criteria) and question sub-issue 13 whose comment confirms criteria → `/buildkit #12` + orchestrator sentence + `Answers: #13` → final line is not `BLOCKED: criteria unclear`, and the size check names the confirmed criteria
- Unit tests: F4.3, one each
- Touches: skills/buildkit/SKILL.md, test/, evals/unattended-answers/
- Builds: the `Answers:` rule under § Under an orchestrator
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: anything in factory/
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 4: Shipkit runs unattended under an orchestrator

- Tracker: #45
- Depends on: none
- Flow: The factory runs /shipkit spec or plan → shipkit never asks in the session; it writes questions and drafts to GitHub and ends with one report line
- Acceptance criteria:
  - F10.1: Given `/shipkit spec #<n>` or `/shipkit plan #<n>` under the orchestrator with open decisions, when it reaches them, then shipkit opens one sub-issue of `#<n>` per decision that has no open sub-issue with the same title yet, with the question label named in the prompt, each holding the decision, why it matters and a recommended answer in the `ask` skill's format ([skills/ask/SKILL.md](../../skills/ask/SKILL.md)). It writes no new document and ends `QUESTIONS: #a, #b`.
  - F10.2: Given `/shipkit spec #<n>` under the orchestrator with no open decisions (with or without `Answers:`), when it runs, then it writes the spec with `Status: draft`, opens or updates one draft PR for the feature whose body says `Refs #<n>` (never a closing keyword), and ends `AWAITING_APPROVAL: spec <path>; PR <url>`.
  - F10.3: Given `/shipkit plan #<n>` under the orchestrator with `The owner approved the spec.` and no plan approval, when it runs, then it sets the spec to `Status: approved (<date>)`, writes the plan with `Status: draft` to the same PR, creates no tracker items, and ends `AWAITING_APPROVAL: plan <path>; PR <url>`.
  - F10.4: Given `/shipkit plan #<n>` under the orchestrator with `The owner approved the plan.`, when it runs, then it sets the plan to `Status: approved (<date>)`, tracks it as plan.md § Track says, skipping slices that already have a sub-issue with the same title (adding the marker `<!-- shipit-factory:slice -->` to each slice body and using the ready label named in the prompt), and ends `TRACKED: #a, #b, …`.
  - F10.5: Given any shipkit run under the orchestrator, when it would ask the human a question, then it asks it as in F10.1 and ends `QUESTIONS:`. It ends `BLOCKED: <reason>` only for something a question can't fix (a missing tool, a failed command).
- End-to-end test: evals/unattended-shipkit-questions/, -spec-draft/, -plan-tracked/: the real `/shipkit spec|plan #<n>` with the orchestrator sentence, shipkit line and label line on a fixture repo with a recording fake `gh` → final line matches `QUESTIONS: #…` / `AWAITING_APPROVAL: spec …; PR …` / `TRACKED: #…`; no question asked in the session; slice bodies carry the marker
- Unit tests: F10.1, F10.2, F10.3, F10.4, F10.5, one each
- Touches: skills/shipkit/SKILL.md, spec.md, plan.md, test/, evals/
- Builds: shipkit's § Under an orchestrator
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: the Builder rule (5)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 5: Shipkit leaves slices to the factory in a watched repo

- Tracker: #46
- Depends on: none
- Flow: Someone runs /shipkit in a repo the factory builds → shipkit labels slices ready but doesn't build them itself
- Acceptance criteria:
  - F11.1: Given a repo whose SDLC doc has a `Builder` row set to `shipit factory`, when `/shipkit` reaches Dispatch, then it starts no slice agents, and its state report says the factory builds ready slices.
  - F11.2: Given `/shipkit init` in any repo, when the conventions doc is written, then it has a `Builder` row (`shipit factory` or `shipkit`), asked as one more wizard question.
- End-to-end test: test/builder-rule.test.js plus evals/builder-factory/: a fixture repo whose SDLC doc has `| Builder | shipit factory |` and an approved plan with ready slices → `/shipkit` starts no Agent calls and its report says the factory builds them
- Unit tests: F11.1, F11.2, one each
- Touches: skills/shipkit/SKILL.md (Dispatch), init.md, templates/sdlc-conventions.md, docs/conventions/ai-sdlc.md (Builder row)
- Builds: the `Builder` row
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing in factory/
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 6: A big request becomes a feature with questions, and answers move it on

- Tracker: #47
- Depends on: 2
- Flow: Owner submits a request bigger than one PR → the factory opens question issues, each with a recommended answer · Owner answers each question in a comment and adds answered → the next poll continues where it stopped
- Acceptance criteria:
  - F3.1: Given a `request` run that ends `BLOCKED: too big…`, when it finishes, then the issue has `spec` and no longer has `request`, `building` or `blocked`.
  - F3.2: Given a `request` run that ends `BLOCKED: criteria unclear; proposed: <text>`, when it finishes, then exactly one open sub-issue of the request has the `question` label and the marker `<!-- shipit-factory:question -->`, with `<text>` in its body and a request to confirm or correct it in a comment (an existing one is reused, rule 7); the request keeps `request` and loses `building`.
  - F3.3: Given a runnable issue labelled `spec`, when a poll runs with a free slot, then `claude` runs in its worktree with the prompt `/shipkit spec #<n>`, the shared orchestrator sentence, the shipkit line and the label line (§ Approach).
  - F3.4: Given that run ends `QUESTIONS: #a, #b`, when it finishes, then the issue keeps `spec`, loses `building`, and `#a` and `#b` are open sub-issues of it, each labelled `question`.
  - F3.5: Given an issue in `request`, `spec` or `plan` with an open question, when a poll runs, then the issue isn't claimed.
  - F4.1: Given an open question that gains `answered` from a trusted user (F9), when a poll runs, then the factory closes it.
  - F4.2: Given an issue in `request`, `spec` or `plan` with no open question and at least one closed `question` sub-issue, when a poll runs with a free slot, then it runs again as in F2.1, F3.3 or F5.3, with the line `Answers: #a, #b` naming them.
  - F2.3 (added at planning): Given an issue with `building` and a stage label (`request`, `spec` or `plan`) and no live run when the factory starts, when the first poll runs, then it runs again (P1-F3.4) with the prompt its stage and labels give (including `Answers:`, approval and `Revise:` lines).
- End-to-end test: factory/e2e/feature-questions.e2e.test.ts: request #7, fake claude ends `BLOCKED: too big, 3 outcomes (…); run /shipkit #7` → #7 has `spec` → next poll (prompt `/shipkit spec #7`) ends `QUESTIONS: #8, #9` with #8/#9 as question sub-issues → poll: #7 not claimed → owner adds `answered` to #8, #9 → poll closes them → next poll runs `/shipkit spec #7` with `Answers: #8, #9`; request #10 ending `BLOCKED: criteria unclear; proposed: X` → one marked question, reused on rerun; restart with #7 `building`+`spec` → resumes with the spec prompt. F4.2's plan rerun is covered by slice 9's e2e
- Unit tests: F3.1, F3.2, F3.3, F3.4, F3.5, F4.1, F4.2, F2.3, one each
- Touches: factory/src/{stages,runner,poll,resume,github}.ts
- Builds: `RunResult.questions`, the `request` and `spec` rows, rules 1–3 and 7 for questions, `GitHub.subIssues`, `GitHub.closeIssue`, `createIssue(…, parent)`, the shipkit prompt lines, resume through `promptFor`; `trusted()` on `answered`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: approvals (9); Unexpected endings follow part 1's blocked handling until slice 9
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 7: Waiting slices start when their blockers close

- Tracker: #48
- Depends on: 6
- Flow: A slice's blockers merge → the slice gets ready and part 1 builds it
- Acceptance criteria:
  - F8.1: Given an open sub-issue of a `tracking` issue whose body has the marker `<!-- shipit-factory:slice -->` and a line `Blocked by: #a, #b`, with no factory label, when a poll runs and `#a` and `#b` are closed (read from the parent's sub-issues), then it gains `ready`.
  - F8.2: Given the same sub-issue while any blocker is still open, when a poll runs, then its labels are unchanged.
  - F8.3: Given a `tracking` issue whose sub-issues are all closed, when a poll runs, then it is closed with a comment listing them, and its worktree is removed as in P1-F4.
  - F8.4 (added at planning): Given an issue labelled `tracking`, when a poll runs with a free slot, then it is never claimed and no `claude` starts for it.
- End-to-end test: factory/e2e/unblock.e2e.test.ts: parent #7 `tracking` with marked sub-issues #8 (closed), #9 `Blocked by: #8`, #10 `Blocked by: #8, #9` → poll: #9 gets `ready`, #10 unchanged, #7 never claimed → close #9 and #10 → poll closes #7 with a comment and removes its worktree
- Unit tests: F8.1, F8.2, F8.3, F8.4, one each
- Touches: factory/src/{unblock,poll,queue,worktree}.ts
- Builds: `unblock.ts`; reuses `removeWorktree`/`hasUnsavedWork` from `worktree.ts` (no second removal path)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 8: See each feature's stage in status

- Tracker: #49
- Depends on: 6
- Flow: Owner runs shipit-factory status → sees each request and feature with its stage and what it waits for
- Acceptance criteria:
  - F12.1: Given a running factory, when `shipit-factory status` runs, then per repo it also lists each issue labelled `request`, `spec`, `plan` or `tracking` with its stage and what it waits for: `questions #a, #b`, `your approval (spec|plan)`, `blocked`, `a free slot`, `running`, or `slices #a…` with how many are closed.
- End-to-end test: factory/e2e/status-stages.e2e.test.ts: one issue each in request (queued), spec (questions #8), spec (blocked) and tracking (2 of 3 slices closed) → `status` shows each with its wait reason; slice 9 adds the approval line's test
- Unit tests: F12.1, one each
- Touches: factory/src/status.ts, README.md
- Builds: stage lines in `status`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: the graph (part 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 9: Approvals move a feature to plan and sub-issues; changes revise it

- Tracker: #50
- Depends on: 6
- Flow: Owner adds approved at each gate → the factory writes the plan, then creates the sub-issues, and the ready ones start building · Owner comments what to change and adds changes-requested → the factory revises the spec or plan and asks for approval again
- Acceptance criteria:
  - F5.1: Given a `spec` or `plan` run that ends `AWAITING_APPROVAL: <spec|plan> <path>; PR <url>`, when it finishes, then the issue has `awaitingApproval`, loses `building`, `approved` and `changesRequested`, and gets one comment linking the PR and the path. That comment carries the marker `<!-- shipit-factory:awaiting -->`.
  - F5.2: Given an issue with `spec`, `awaitingApproval` and `approved`, when a poll runs, then it has `plan` and no longer has `spec`, `awaitingApproval` or `approved`, without any run.
  - F5.3: Given a runnable issue labelled `plan`, when a poll runs with a free slot, then `claude` runs `/shipkit plan #<n>` with the orchestrator, shipkit and label lines and `The owner approved the spec.`
  - F5.4: Given an issue with `plan`, `awaitingApproval` and `approved`, when a poll runs with a free slot, then `claude` runs `/shipkit plan #<n>` with those lines and `The owner approved the plan.`
  - F5.5: Given that run ends `TRACKED: #a, #b, …`, when it finishes, then the issue has `tracking` and no longer has `plan`, `awaitingApproval`, `approved` or `building`.
  - F6.1: Given an issue with `awaitingApproval` and `changesRequested`, when a poll runs with a free slot, then the stage's run starts with the line `Revise: address the comments on #<n> and on <PR url> made after the latest comment marked <!-- shipit-factory:awaiting -->`.
  - F6.2: Given that run, when it reports, then `changesRequested` is removed and the report is handled as for the stage (rules 5 and 6). A run interrupted before reporting keeps `changesRequested`, so a resume (P1-F3.4) runs it with the `Revise:` line again.
  - F6.3: Given an issue with `awaitingApproval`, `approved` and `changesRequested`, when a poll runs, then `approved` is removed and the issue is revised as in F6.1, not advanced.
  - F6.4 (added 2026-12-10, owner decision): Given `/shipkit spec #<n>` or `/shipkit plan #<n>` under the orchestrator with a `Revise:` line, when it runs, then it edits the existing draft on the same PR to address each of those comments, posts one comment on the PR summarising what changed per comment, and ends `AWAITING_APPROVAL: <spec|plan> <path>; PR <url>`.
- End-to-end test: factory/e2e/approvals.e2e.test.ts: #7 `spec`; fake claude ends `AWAITING_APPROVAL: spec docs/specs/x.md; PR …/20` → marked comment, `awaitingApproval` → owner adds `approved` → poll moves to `plan` with no run → run (prompt has `The owner approved the spec.`) ends `QUESTIONS: #30` → answer → rerun with `Answers: #30` ends `AWAITING_APPROVAL: plan …` → owner adds `changes-requested` and `approved` → `approved` removed, revise run with `Revise:` → `approved` → run with `The owner approved the plan.` ends `TRACKED: #21, #22` → `tracking`; status shows `your approval (plan)` while waiting
- Unit tests: F5.1, F5.2, F5.3, F5.4, F5.5, F6.1, F6.2, F6.3, one each; F6.4 by a content test in `test/` plus the eval case `evals/unattended-shipkit-revise/`
- Touches: factory/src/{stages,runner,poll,status}.ts, skills/shipkit/SKILL.md (§ Under an orchestrator: `Revise:`), test/, evals/unattended-shipkit-revise/
- Builds: the gate rows, rule 5, `RunResult.awaitingApproval`/`tracked`; `trusted()` on `approved` and `changesRequested`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: failures (10); Unexpected endings follow part 1's blocked handling until slice 9
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 10: A failed stage can be retried

- Tracker: #51
- Depends on: 9
- Flow: A stage run fails → the issue is blocked; the owner removes blocked → the same stage runs again
- Acceptance criteria:
  - F7.1: Given a `request`, `spec` or `plan` run whose ending isn't listed for its row (including any `BLOCKED:` other than too big and criteria unclear), or that fails as in P1-F2.2–F2.3, when it finishes, then the issue keeps its stage label, loses `building` and `awaitingApproval`, has `blocked`, and gets one comment quoting the ending and saying to remove `blocked` to retry.
  - F7.2: Given an issue with a stage label and `blocked`, when a poll runs, then it isn't runnable.
  - F7.3: Given that issue, when a trusted user removes `blocked`, then the next poll with a free slot runs the same stage again.
- End-to-end test: factory/e2e/stage-failures.e2e.test.ts: #7 `spec` run ends `BLOCKED: no network` → `blocked` + one comment, not rerun next poll → owner removes `blocked` → `/shipkit spec #7` runs again; #8 `plan` ending `DONE: PR …` (unexpected) → blocked; `blocked` removed by `mallory` (read) → ignored
- Unit tests: F7.1, F7.2, F7.3, one each
- Touches: factory/src/{stages,blocked,poll}.ts
- Builds: rule 6; `trusted()` on removing `blocked`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Criteria coverage

42 criteria, each in exactly one slice: 1: F9.1, F9.2, F9.3; 2: F1.1, F1.2, F1.3, F2.1, F2.2, F7.4; 3: F4.3; 4: F10.1, F10.2, F10.3, F10.4, F10.5; 5: F11.1, F11.2; 6: F3.1, F3.2, F3.3, F3.4, F3.5, F4.1, F4.2, F2.3; 7: F8.1, F8.2, F8.3, F8.4; 8: F12.1; 9: F5.1, F5.2, F5.3, F5.4, F5.5, F6.1, F6.2, F6.3, F6.4; 10: F7.1, F7.2, F7.3.

## Deployment

- Tracker: #52 · Blocked by: every slice item · Deployed by: the owner, ticking each step

1. [ ] After slice 1 merges: `git pull`, `npm install` in `factory/`, restart the factory (repo: shipit; slice 1) — the trust check must be live before any new label exists.
2. [ ] After slice 2 merges, before restarting: `shipit-factory labels` (slice 2) — slice 2 makes every new label role required, so repos show `missing labels` and stop claiming until they exist.
3. [ ] Before the first request with unclear criteria: slice 3 merged and the plugin updated (`/plugin update shipit`) — otherwise a rerun after an answer ends `criteria unclear` again.
4. [ ] Before the first big request: slice 4 merged and the plugin updated — otherwise spec runs stall until they time out.
5. [ ] Release: a `chore:` commit bumps `.claude-plugin/plugin.json` (minor), per `ai-sdlc.md` § Release.
6. [ ] Check after deploy: `shipit-factory request` a small change on this repo and watch it reach `in-review`; roll back by stopping the factory.
