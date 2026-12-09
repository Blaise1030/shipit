# Factory intake, questions and approvals: slice plan

- Status: draft
- Spec: [docs/specs/2026-12-10-factory-intake.md](../specs/2026-12-10-factory-intake.md)
- Parent: <tracker id>
- Cost: $unknown · model opus · review opus · generated 2026-12-10

```mermaid
flowchart LR
  S1[1 · A request becomes an issue and]
  S2[2 · Buildkit reads answered questions as c]
  S3[3 · Shipkit runs unattended under an orche]
  S4[4 · Shipkit leaves slices to the factory i]
  S5[5 · A big request becomes a feature with q]
  S6[6 · Waiting slices start when their blocke]
  S7[7 · Only collaborators steer the factory]
  S8[8 · Approvals move a feature to plan and s]
  S9[9 · A failed stage can be retried; conflic]
  S10[10 · See each feature's stage in status]
  S1 --> S5
  S1 --> S6
  S1 --> S7
  S5 --> S8
  S8 --> S9
  S8 --> S10
```

Waves (each slice waits for its dependencies to merge, per `branching.md`): **1, 2, 3, 4** → **5, 6, 7** → **8** → **9, 10**.

The end-to-end harness from part 1 (`factory/e2e/harness/`) exists, so there is no slice 0. **Rebase hotspots:** `factory/src/poll.ts` and `stages.ts`; each slice adds its own rows and steps. **Every slice touching `factory/`** runs `/security-review` before ready-for-review. Skill slices (2, 3, 4) prove behaviour with content tests plus eval cases, as part 1's slice 2 did; they don't depend on the factory slices.

## Slice 1: A request becomes an issue and, if small, a PR (walking skeleton)

- Tracker: <id>
- Depends on: none
- Flow: Owner runs shipit-factory request → sees a new issue with the request label, which the factory picks up
- Acceptance criteria:
  - F1.1: Given a watched repo, when the owner runs `shipit-factory request --repo <owner/name> --title "<t>" "<text>"`, then an issue titled `<t>` exists in that repo with the `request` label, a body holding `<text>` under `## Request`, and the command prints its URL.
  - F1.2: Given `--build-model <m>`, when the request is created, then its body also has the line `Models: build <m>` (P1-F1.4).
  - F1.3: Given a repo not listed in `shipit.yml`, or one whose state isn't `watching`, when `shipit-factory request` runs, then it creates nothing, exits non-zero and says why.
  - F2.1: Given a runnable issue labelled `request` and a free slot, when a poll runs, then it is claimed (`building` added, `request` kept) and `/buildkit #<n>` runs as in P1-F1.2–F1.4, taking its turn in the shared oldest-first queue.
  - F2.2: Given a `request` run that ends `DONE: PR <url>`, when it finishes, then the issue has `inReview` and no longer has `request` or `building`.
- End-to-end test: factory/e2e/request.e2e.test.ts: `shipit-factory request --repo … --title T --build-model haiku "text"` → fake gh has issue #7 with `factory:request`, `## Request`, `Models: build haiku` → `start --max-polls 1` with fake claude ending `DONE: PR …/8` → #7 has `factory:in-review`, not `request`/`building`; fake claude's prompt starts `/buildkit #7`; an unwatched repo → exit non-zero, no issue
- Unit tests: F1.1, F1.2, F1.3, F2.1, F2.2, one each
- Touches: factory/src/{config,runner,queue,stages,intake,cli,repoHealth}.ts, README.md (request command), docs/conventions/ai-sdlc.md (Labels row: new roles)
- Builds: the new label roles in `shipit.yml` (all of them, so later slices only use them); `RunRequest.prompt` replacing the fixed `/buildkit` line; `RunResult` unchanged kinds for now; `stages.ts` with `stageOf` and `onReport` for the `request` row's `DONE`; `intake.ts`; `shipit-factory request`; repoHealth checks and `labels` creates every role; `GitHub.createIssue`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: too big / criteria unclear (5), approvals (8), failures beyond part 1's (9)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 2: Buildkit reads answered questions as confirmed criteria

- Tracker: <id>
- Depends on: none
- Flow: Owner answers each question in a comment and adds answered → the next poll continues where it stopped
- Acceptance criteria:
  - F4.3: Given `/buildkit #<n>` run under the orchestrator with `Answers: #a`, when it checks the outcome, then it takes the criteria confirmed or corrected in `#a`'s comments as the item's confirmed criteria, and doesn't end `BLOCKED: criteria unclear` for them again.
- End-to-end test: evals/unattended-answers/: fixture repo with issue 12 (vague criteria) and question sub-issue 13 whose comment confirms criteria → prompt `/buildkit #12` + orchestrator sentence + `Answers: #13` → final line is not `BLOCKED: criteria unclear`, and the size check line names the confirmed criteria
- Unit tests: F4.3, one each
- Touches: skills/buildkit/SKILL.md, test/, evals/unattended-answers/
- Builds: the `Answers:` rule under § Under an orchestrator
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: anything in factory/
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 3: Shipkit runs unattended under an orchestrator

- Tracker: <id>
- Depends on: none
- Flow: The factory runs /shipkit spec or plan → shipkit never asks in the session; it writes questions and drafts to GitHub and ends with one report line
- Acceptance criteria:
  - F10.1: Given `/shipkit spec #<n>` or `/shipkit plan #<n>` under the orchestrator with open decisions, when it reaches them, then shipkit opens one sub-issue of `#<n>` per decision that has no open sub-issue with the same title yet, with the question label named in the prompt, each holding the decision, why it matters and a recommended answer in the `ask` skill's format ([skills/ask/SKILL.md](../../skills/ask/SKILL.md)). It writes no new document and ends `QUESTIONS: #a, #b`.
  - F10.2: Given `/shipkit spec #<n>` under the orchestrator with no open decisions (with or without `Answers:`), when it runs, then it writes the spec with `Status: draft`, opens or updates one draft PR for the feature whose body says `Refs #<n>` (never a closing keyword), and ends `AWAITING_APPROVAL: spec <path>; PR <url>`.
  - F10.3: Given `/shipkit plan #<n>` under the orchestrator with `The owner approved the spec.` and no plan approval, when it runs, then it sets the spec to `Status: approved (<date>)`, writes the plan with `Status: draft` to the same PR, creates no tracker items, and ends `AWAITING_APPROVAL: plan <path>; PR <url>`.
  - F10.4: Given `/shipkit plan #<n>` under the orchestrator with `The owner approved the plan.`, when it runs, then it sets the plan to `Status: approved (<date>)`, tracks it as plan.md § Track says, skipping slices that already have a sub-issue with the same title (adding the marker `<!-- shipit-factory:slice -->` to each slice body and using the ready label named in the prompt), and ends `TRACKED: #a, #b, …`.
  - F10.5: Given any shipkit run under the orchestrator, when it would ask the human a question, then it asks it as in F10.1 and ends `QUESTIONS:`. It ends `BLOCKED: <reason>` only for something a question can't fix (a missing tool, a failed command).
- End-to-end test: evals/unattended-shipkit-questions/, evals/unattended-shipkit-spec-draft/, evals/unattended-shipkit-plan-tracked/: each runs the real `/shipkit spec|plan #<n>` with the orchestrator sentence, the shipkit line and a label line on a fixture repo with a fake `gh` that records calls → final line matches `QUESTIONS: #…` / `AWAITING_APPROVAL: spec …; PR …` / `TRACKED: #…`; no question asked in the session; slice bodies carry the marker
- Unit tests: F10.1, F10.2, F10.3, F10.4, F10.5, one each
- Touches: skills/shipkit/SKILL.md, spec.md, plan.md, test/, evals/
- Builds: shipkit's § Under an orchestrator
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: the Builder rule (4)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 4: Shipkit leaves slices to the factory in a watched repo

- Tracker: <id>
- Depends on: none
- Flow: Someone runs /shipkit in a repo the factory builds → shipkit labels slices ready but doesn't build them itself
- Acceptance criteria:
  - F11.1: Given a repo whose SDLC doc has a `Builder` row set to `shipit factory`, when `/shipkit` reaches Dispatch, then it starts no slice agents, and its state report says the factory builds ready slices.
  - F11.2: Given `/shipkit init` in any repo, when the conventions doc is written, then it has a `Builder` row (`shipit factory` or `shipkit`), asked as one more wizard question.
- End-to-end test: test/builder-rule.test.js content tests plus evals/builder-factory/: a fixture repo whose SDLC doc has `| Builder | shipit factory |` and an approved plan with ready slices → `/shipkit` starts no Agent calls and its report says the factory builds them
- Unit tests: F11.1, F11.2, one each
- Touches: skills/shipkit/SKILL.md (Dispatch), init.md, templates/sdlc-conventions.md, docs/conventions/ai-sdlc.md (this repo's Builder row: shipit factory)
- Builds: the `Builder` row
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing in factory/
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, and the PR links this item

## Slice 5: A big request becomes a feature with questions, and answers move it on

- Tracker: <id>
- Depends on: 1
- Flow: Owner submits a request bigger than one PR → the factory opens question issues, each with a recommended answer · Owner answers each question in a comment and adds answered → the next poll continues where it stopped
- Acceptance criteria:
  - F3.1: Given a `request` run that ends `BLOCKED: too big…`, when it finishes, then the issue has `spec` and no longer has `request`, `building` or `blocked`.
  - F3.2: Given a `request` run that ends `BLOCKED: criteria unclear; proposed: <text>`, when it finishes, then exactly one open sub-issue of the request has the `question` label and the marker `<!-- shipit-factory:question -->`, with `<text>` in its body and a request to confirm or correct it in a comment (an existing one is reused, rule 7); the request keeps `request` and loses `building`.
  - F3.3: Given a runnable issue labelled `spec`, when a poll runs with a free slot, then `claude` runs in its worktree with the prompt `/shipkit spec #<n>`, the shared orchestrator sentence, the shipkit line and the label line (§ Approach).
  - F3.4: Given that run ends `QUESTIONS: #a, #b`, when it finishes, then the issue keeps `spec`, loses `building`, and `#a` and `#b` are open sub-issues of it, each labelled `question`.
  - F3.5: Given an issue in `request`, `spec` or `plan` with an open question, when a poll runs, then the issue isn't claimed.
  - F4.1: Given an open question that gains `answered` from a trusted user (F9), when a poll runs, then the factory closes it.
  - F4.2: Given an issue in `request`, `spec` or `plan` with no open question and at least one closed `question` sub-issue, when a poll runs with a free slot, then it runs again as in F2.1, F3.3 or F5.3, with the line `Answers: #a, #b` naming them.
- End-to-end test: factory/e2e/feature-questions.e2e.test.ts: request #7, fake claude ends `BLOCKED: too big, 3 outcomes (…); run /shipkit #7` → #7 has `spec` → next poll fake claude (prompt `/shipkit spec #7`) ends `QUESTIONS: #8, #9` with #8/#9 as question sub-issues → poll: #7 not claimed → add `answered` to #8 and #9 → poll closes them → next poll runs `/shipkit spec #7` with `Answers: #8, #9`; plus request #10 ending `BLOCKED: criteria unclear; proposed: X` → one marked question sub-issue, reused on a rerun
- Unit tests: F3.1, F3.2, F3.3, F3.4, F3.5, F4.1, F4.2, one each
- Touches: factory/src/{stages,runner,poll,github}.ts
- Builds: `RunResult.questions`, the `request` and `spec` rows' endings, rules 1–3 and 7 for questions, `GitHub.subIssues`, `GitHub.closeIssue`, `createIssue(…, parent)`, the shipkit prompt lines (orchestrator sentence, shipkit line, label line)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: approvals (8)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 6: Waiting slices start when their blockers close

- Tracker: <id>
- Depends on: 1
- Flow: A slice's blockers merge → the slice gets ready and part 1 builds it
- Acceptance criteria:
  - F8.1: Given an open sub-issue of a `tracking` issue whose body has the marker `<!-- shipit-factory:slice -->` and a line `Blocked by: #a, #b`, with no factory label, when a poll runs and `#a` and `#b` are closed (read from the parent's sub-issues), then it gains `ready`.
  - F8.2: Given the same sub-issue while any blocker is still open, when a poll runs, then its labels are unchanged.
  - F8.3: Given a `tracking` issue whose sub-issues are all closed, when a poll runs, then it is closed with a comment listing them, and its worktree is removed as in P1-F4.
- End-to-end test: factory/e2e/unblock.e2e.test.ts: parent #7 `tracking` with marked sub-issues #8 (no blockers, closed), #9 `Blocked by: #8`, #10 `Blocked by: #8, #9` → poll: #9 gets `ready`, #10 unchanged → close #9 and #10 → poll closes #7 with a comment and removes its worktree
- Unit tests: F8.1, F8.2, F8.3, one each
- Touches: factory/src/{unblock,poll}.ts
- Builds: `unblock.ts`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 7: Only collaborators steer the factory

- Tracker: <id>
- Depends on: 1
- Flow: Someone without write access adds a factory label → the factory ignores it and says so once
- Acceptance criteria:
  - F9.1: Given the factory is about to act on a label it doesn't itself add (`ready`, `request`, `spec`, `plan`, `answered`, `approved`, `changesRequested`, or the removal of `blocked`), when the latest actor of that label event has a permission below `write`, then the factory takes no action for it.
  - F9.2: Given the factory ignores a label as in F9.1, then the issue gets one comment, carrying the marker `<!-- shipit-factory:untrusted-label -->`, naming the label and saying a collaborator with write access must add it.
  - F9.3: Given the same label added by a user with `write`, `maintain` or `admin`, when a poll runs, then the factory acts on it as the other flows say.
- End-to-end test: factory/e2e/trust.e2e.test.ts: fake gh reports `ready` on #7 added by `mallory` (read) and on #8 by `owner` (admin) → poll claims only #8; #7 gets one marked comment across two polls
- Unit tests: F9.1, F9.2, F9.3, one each
- Touches: factory/src/{trust,github,queue,poll}.ts, README.md (trust model)
- Builds: `GitHub.labelActor`, `GitHub.permission`, `trusted()`, checked at the point each later step acts
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: gate labels added by later slices (5, 8, 9) call `trusted()` in their own slice
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 8: Approvals move a feature to plan and sub-issues; changes revise it

- Tracker: <id>
- Depends on: 5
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
- End-to-end test: factory/e2e/approvals.e2e.test.ts: #7 `spec`; fake claude ends `AWAITING_APPROVAL: spec docs/specs/x.md; PR …/20` → marked comment, `awaitingApproval` → add `approved` → poll moves to `plan` with no run → run (prompt has `The owner approved the spec.`) ends `AWAITING_APPROVAL: plan …` → add `changes-requested` and `approved` → `approved` removed, revise run with `Revise:` line → add `approved` → run with `The owner approved the plan.` ends `TRACKED: #21, #22` → `tracking`
- Unit tests: F5.1, F5.2, F5.3, F5.4, F5.5, F6.1, F6.2, F6.3, one each
- Touches: factory/src/{stages,runner,poll}.ts
- Builds: the gate rows, rule 5, `RunResult.awaitingApproval`/`tracked`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: failures (9)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 9: A failed stage can be retried; conflicting labels are flagged

- Tracker: <id>
- Depends on: 8
- Flow: A stage run fails → the issue is blocked; the owner removes blocked → the same stage runs again
- Acceptance criteria:
  - F7.1: Given a `request`, `spec` or `plan` run whose ending isn't listed for its row (including any `BLOCKED:` other than too big and criteria unclear), or that fails as in P1-F2.2–F2.3, when it finishes, then the issue keeps its stage label, loses `building` and `awaitingApproval`, has `blocked`, and gets one comment quoting the ending and saying to remove `blocked` to retry.
  - F7.2: Given an issue with a stage label and `blocked`, when a poll runs, then it isn't runnable.
  - F7.3: Given that issue, when a trusted user removes `blocked`, then the next poll with a free slot runs the same stage again.
  - F7.4: Given an issue with more than one of `ready`, `request`, `spec`, `plan`, `tracking`, when a poll runs, then it isn't claimed and gets one comment (rule 4).
- End-to-end test: factory/e2e/stage-failures.e2e.test.ts: #7 `spec` run ends `BLOCKED: no network` → `blocked` + one comment, not rerun on the next poll → remove `blocked` → runs `/shipkit spec #7` again; #8 `plan` ending `DONE: PR …` (unexpected) → blocked; #9 with `ready` and `spec` → not claimed, one marked comment
- Unit tests: F7.1, F7.2, F7.3, F7.4, one each
- Touches: factory/src/{stages,blocked,poll}.ts
- Builds: rules 4 and 6
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 10: See each feature's stage in status

- Tracker: <id>
- Depends on: 8
- Flow: Owner runs shipit-factory status → sees each request and feature with its stage and what it waits for
- Acceptance criteria:
  - F12.1: Given a running factory, when `shipit-factory status` runs, then per repo it also lists each issue labelled `request`, `spec`, `plan` or `tracking` with its stage and what it waits for: `questions #a, #b`, `your approval (spec|plan)`, `blocked`, `a free slot`, `running`, or `slices #a…` with how many are closed.
- End-to-end test: factory/e2e/status-stages.e2e.test.ts: one issue each in request (queued), spec (questions #8), plan (awaiting approval), spec (blocked) and tracking (2 of 3 slices closed) → `status` shows each with its wait reason
- Unit tests: F12.1, one each
- Touches: factory/src/status.ts, README.md
- Builds: stage lines in `status`
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: the graph (part 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Criteria coverage

39 criteria, each in exactly one slice: slice 1: F1.1, F1.2, F1.3, F2.1, F2.2; slice 2: F4.3; slice 3: F10.1, F10.2, F10.3, F10.4, F10.5; slice 4: F11.1, F11.2; slice 5: F3.1, F3.2, F3.3, F3.4, F3.5, F4.1, F4.2; slice 6: F8.1, F8.2, F8.3; slice 7: F9.1, F9.2, F9.3; slice 8: F5.1, F5.2, F5.3, F5.4, F5.5, F6.1, F6.2, F6.3; slice 9: F7.1, F7.2, F7.3, F7.4; slice 10: F12.1.

## Deployment

Merge only: merging to `main` releases the skill changes (slices 2–4) with the next version bump; the factory runs from your clone (`git pull`, `npm install` in `factory/`, then `shipit-factory labels` to create the new labels). Don't send big requests to a watched repo until slice 3 (shipkit unattended) is merged and the plugin updated, or spec runs stall until they time out.
