# Factory loop and queue: slice plan

- Status: approved (2026-12-10)
- Spec: [docs/specs/2026-12-10-factory-loop.md](../specs/2026-12-10-factory-loop.md)
- Parent: <tracker id>
- Cost: $unknown · model opus · review opus · generated 2026-12-10

```mermaid
flowchart LR
  S0[0 · e2e harness] --> S1[1 · ready issue → PR<br/>walking skeleton]
  S2[2 · buildkit unattended stops]
  S1 --> S3[3 · models per issue/repo]
  S1 --> S4[4 · failures → blocked]
  S1 --> S6[6 · queue + limit]
  S1 --> S7[7 · worktree cleanup]
  S1 --> S8[8 · config + repo health]
  S1 --> S9[9 · status + single instance]
  S4 --> S5[5 · retry + restart resume]
  S6 --> S5
  S4 --> S9
  S6 --> S9
  S8 --> S9
```

Waves (branches wait for their dependencies to merge, per `branching.md`): **0, 2** → **1** → **3, 4, 6, 7, 8** → **5, 9**.

**Rebase hotspot (not an ownership seam; one owner):** `factory/src/poll.ts`. Slice 1 writes it as a fixed list of step calls (`claim`, `run`, `finish`, …). Each later slice adds its own module and one line to that list, so parallel slices touch it by one line each.

**Test hooks, defined once:** `start --max-polls <n>` stops the loop (slice 1); `runTimeoutMinutes` accepts fractions (slice 4 uses `0.02`); the fake `claude` holds until a file named in its fixture exists (slice 6). Slice 0's fakes are stubs; slice 1 grows them to the stream-json shape it parses.

**Every slice touching `factory/`** also runs `/security-review` before ready-for-review (`ai-sdlc.md` Security row).

## Slice 0: Factory package with a CLI end-to-end harness

- Tracker: <id>
- Depends on: none
- Flow: Developer runs the factory's end-to-end suite → sees `shipit-factory --help` run against a fake `gh`, a fake `claude` and a temp git repo, and pass
- Acceptance criteria: none from the spec (harness slice, required by plan.md when no end-to-end harness exists)
- End-to-end test: `factory/e2e/smoke.e2e.test.ts`: create temp git repo with a bare `origin` → put stub `gh` and `claude` on `PATH` → run `shipit-factory --help` → exit 0, lists `start`, `status`, `labels`
- Unit tests: none (no criteria)
- Touches: `factory/package.json`, `factory/tsconfig.json`, `factory/vitest.config.ts`, `factory/src/cli.ts`, `factory/e2e/harness/` (stub `gh` and `claude` on `PATH`, temp repo helper), `factory/AGENTS.md`, `docs/conventions/verification.md`, `docs/conventions/testing.md`, `docs/conventions/ai-sdlc.md` (Area conventions row)
- Builds: `factory/src/cli.ts` (command skeleton only)
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: any command doing work
- Done when: the smoke test passes, `verification.md` lists `cd factory && npm run typecheck && npm test && npm run e2e`, `testing.md` records decision 1, `/security-review` has run, and the PR links this item

## Slice 1: A ready issue becomes a PR (walking skeleton)

- Tracker: <id>
- Depends on: 0
- Flow: Owner adds the ready label to an issue in a watched repo → when a build slot is free, the factory claims it and runs /buildkit in a worktree, and the issue ends up linked to a ready-for-review PR
- Acceptance criteria:
  - F1.1: Given a watched repo with an open issue labelled `ready` and a free slot, when a poll runs, then the issue has the `building` label and no longer has `ready` or `blocked`.
  - F1.2: Given a claimed issue with no worktree yet, when its run starts, then a git worktree exists at `<worktreeRoot>/<owner>-<repo>/issue-<n>`, detached at the tip of the repo's default branch as fetched in that poll. If the worktree already exists, the run reuses it unchanged.
  - F1.3: Given a claimed issue, when its run starts, then `claude -p --output-format stream-json` runs in the worktree with the prompt `/buildkit #<n>` followed by the orchestrator line from § Approach. It also gets `--allowedTools` with the configured list, plus `--max-budget-usd` when `budgetUsd` is set.
  - F1.5: Given a running build, when the stream's final result ends with a line starting `DONE: PR <url>`, then the issue has `inReview` and no longer has `building`.
  - F1.6: Given any run, when it ends, then its full stream is in `<logDir>/<owner>-<repo>/issue-<n>-<UTC timestamp>.jsonl`.
  - F5.1: Given a valid `shipit.yml`, when `shipit-factory start` runs, then it prints each watched repo with the state `watching`, the labels, the concurrency limit and the poll interval, then polls every `pollIntervalSeconds`.
- End-to-end test: `factory/e2e/ready-to-pr.e2e.test.ts`: `shipit.yml` with one repo → fake `gh` has issue #7 labelled `factory:ready` → fake `claude` ends `DONE: PR https://…/pull/8` → run `start --max-polls 1` → fake `gh` saw `building` added and `ready` removed, then `in-review` added and `building` removed; worktree exists at the expected path; fake `claude` ran in the worktree with the prompt `/buildkit #7` plus the orchestrator line and `--allowedTools`; log `.jsonl` exists
- Unit tests: F1.1, F1.2, F1.3, F1.5, F1.6, F5.1, one each
- Touches: `factory/src/{config,github,runner,poll,cli,worktree}.ts`, `README.md` (Factory section: setup, `start`, and that updating means `git pull` then `npm install` in `factory/`), `docs/conventions/ai-sdlc.md` (Labels row gains `building`, `in-review`)
- Builds: `FactoryConfig`, `loadConfig` (happy path), `GitHub` (`issuesWithLabel`, `setLabels`), `RunRequest`, `RunResult` (`done`), `startRun`, `shipit-factory start [--max-polls]`, the orchestrator line, `poll.ts` as a step list
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: model arguments (3), failures (4), queue order and limit beyond 1 (6), cleanup (7), validation and the other repo states (8), status (9)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 2: Buildkit never waits for a human under an orchestrator

- Tracker: <id>
- Depends on: none (uses the existing `test/` and `evals/` harness, not slice 0's)
- Flow: The factory runs /buildkit with the orchestrator line → every stop that would ask a human ends the run with a BLOCKED report instead
- Acceptance criteria:
  - F7.1: Given buildkit is run with the orchestrator line on an item with more than one independently shippable outcome, when the size check runs, then the run writes no code and ends `BLOCKED: too big, <n> outcomes (<list>); run /shipkit #<n>`.
  - F7.2: Given buildkit is run with the orchestrator line on an item whose criteria are missing or vague, when the outcome check runs, then the run writes no code and ends `BLOCKED: criteria unclear; proposed: <Given/When/Then…>`.
  - F7.3: Given buildkit is run with the orchestrator line in a repo whose SDLC doc lacks a rule the run needs, when it reaches that rule, then the run ends `BLOCKED: missing rule <name>`.
  - F7.4: Given `/shipkit` calls buildkit on a slice, when the size check runs, then it prints `Size check: shipkit slice → OK, one PR` as before.
- End-to-end test: `evals/unattended-too-big/`: the `too-big-for-one-pr` repo, prompt = the orchestrator line + `/buildkit #12` → graders: final line matches `^BLOCKED: too big`, no `.pr/12.md`, no source files changed
- Unit tests: `test/orchestrator-stops.test.js`, one content test per criterion F7.1–F7.4 (the rule and each `BLOCKED:` wording are in `skills/buildkit/SKILL.md`)
- Touches: `skills/buildkit/SKILL.md`, `test/`, `evals/unattended-too-big/`
- Builds: the Buildkit change table
- Owner: Blaise1030 · Shared seams: none (the PR notes it changes every orchestrated buildkit run)
- Not in this slice: anything in `factory/`
- Done when: every criterion above has a passing test, the eval case passes with the plugin, the required checks are green, and the PR links this item

## Slice 3: Choose models per issue or per repo

- Tracker: <id>
- Depends on: 1
- Flow: Owner writes `Models: build haiku` in an issue, or sets models in `shipit.yml` → the run uses those models
- Acceptance criteria:
  - F1.4: Given a claimed issue, when its run starts, then the prompt carries buildkit's `--build-model <b>` and `--review-model <r>` arguments (inside the prompt, after `/buildkit #<n>`; they aren't `claude` CLI flags), each from the first that sets it: a `Models:` line in the issue body (`Models: build <b> · review <r>`, either half optional), then the repo's `models` in `shipit.yml`, then the top-level `models`. A model set nowhere gets no flag, so buildkit falls back to the repo's `Models` rule and then the session model. The factory passes names through as written, and buildkit rejects unknown ones (the run ends `BLOCKED`).
- End-to-end test: `factory/e2e/models.e2e.test.ts`: top-level `review: opus`, repo `build: sonnet`, issue body `Models: build haiku` → the prompt argument fake `claude` received is `/buildkit #7 --build-model haiku --review-model opus` (plus the orchestrator line); a second issue with no line gets `/buildkit #8 --build-model sonnet --review-model opus`; with nothing set anywhere, the prompt has neither argument
- Unit tests: F1.4
- Touches: `factory/src/models.ts` (NEW), `factory/src/poll.ts`
- Builds: `Models`, model resolution
- Owner: Blaise1030 · Shared seams: `factory/src/poll.ts`
- Not in this slice: setting models from a UI (part 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 4: A run that can't finish is blocked

- Tracker: <id>
- Depends on: 1
- Flow: A run ends BLOCKED, fails or times out → the issue shows the blocked label and why, and the factory moves on
- Acceptance criteria:
  - F2.1: Given a running build, when the final result ends with a line starting `BLOCKED:`, then the factory removes `building` and writes no label or comment of its own.
  - F2.2: Given a running build, when `claude` exits non-zero, or exits without a final `DONE:` or `BLOCKED:` line (including a budget stop), then the issue has `blocked` and no longer has `building`, and it gets one comment with the exit code, the last 20 lines of the final result text and the log path.
  - F2.3: Given a running build, when it has run longer than `runTimeoutMinutes`, then the process is stopped and the issue is blocked as in F2.2 with the reason `timed out after <m> minutes`. Each run, including a resumed one, gets the full timeout.
- End-to-end test: `factory/e2e/blocked.e2e.test.ts`: three issues; fake `claude` ends `BLOCKED: x`, exits 1, and outlives `runTimeoutMinutes: 0.02` → first: only `building` removed, no comment; second and third: `blocked` added, one comment each with the reason and log path
- Unit tests: F2.1, F2.2, F2.3
- Touches: `factory/src/runner.ts`, `factory/src/poll.ts`
- Builds: `RunResult` (`blocked`, `failed`, `timedOut`), `GitHub.comment`
- Owner: Blaise1030 · Shared seams: `factory/src/poll.ts`
- Not in this slice: retrying a blocked issue (5)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 5: Retry a blocked issue, and resume after a restart

- Tracker: <id>
- Depends on: 4, 6
- Flow: Owner re-adds ready to a blocked issue, or restarts the factory mid-run → the run continues in the same worktree, nothing lost
- Acceptance criteria:
  - F2.4: Given a blocked issue, when the owner adds `ready` again, then the next poll with a free slot claims it as in F1.1 and runs it in its existing worktree (F1.2). Buildkit's State table picks up from the branch or PR already there, so no commit is lost.
  - F3.4: Given the factory starts while issues carry `building` and no run is active for them, when the first poll runs, then each is run again as in F1.3 in its existing worktree, counted against the limit.
- End-to-end test: `factory/e2e/resume.e2e.test.ts`: issue blocked with a worktree holding one local commit → add `factory:ready` → poll → same worktree path, commit still there, fake `claude` ran in it; then: issue labelled `building`, no process → `start` → fake `claude` ran in the existing worktree
- Unit tests: F2.4, F3.4
- Touches: `factory/src/poll.ts`, `factory/src/worktree.ts`
- Builds: the start-up scan for orphaned `building` issues
- Owner: Blaise1030 · Shared seams: `factory/src/poll.ts`
- Not in this slice: none
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 6: The queue runs a few at a time

- Tracker: <id>
- Depends on: 1
- Flow: Owner labels more issues than there are slots → they build oldest first, never more than the limit at once
- Acceptance criteria:
  - F3.1: Given `concurrency: N` and more than N ready issues across all watched repos, when polls run, then at most N runs are active at any moment.
  - F3.2: Given more ready issues than free slots, when a slot frees, then the next one claimed is the oldest open ready issue by creation time, across all repos.
  - F3.3: Given ready issues waiting for a slot, when a poll runs, then their labels are unchanged.
- End-to-end test: `factory/e2e/queue.e2e.test.ts`: two repos, five ready issues with set creation times, `concurrency: 2`, fake `claude` that waits for a signal → never more than 2 fake `claude` processes; waiting issues' labels untouched; two claims in the same repo in one poll both get worktrees; release one → next claimed is the oldest
- Unit tests: F3.1, F3.2, F3.3
- Touches: `factory/src/queue.ts` (NEW), `factory/src/poll.ts`
- Builds: queue ordering by `createdAt`, slot accounting, one-at-a-time git commands per local clone (`fetch`, `worktree add`/`remove`/`prune` share a lock), so two runs in one repo don't collide
- Owner: Blaise1030 · Shared seams: `factory/src/poll.ts`
- Not in this slice: changing the limit while running (restart; part 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 7: Worktrees go away after the PR is done

- Tracker: <id>
- Depends on: 1
- Flow: Owner merges or closes the PR → on the next poll the worktree is removed
- Acceptance criteria:
  - F4.1: Given an issue with `inReview` whose PR is merged, when a poll runs, then the worktree is removed, `git worktree prune` runs in that repo, and `inReview` is removed.
  - F4.2: Given an issue with `inReview` whose PR is closed without merging, when a poll runs, then the same happens as in F4.1, and the issue gets one comment: `PR closed without merge; worktree removed. Add <ready> to try again.`
  - F4.3: Given such an issue whose worktree has uncommitted changes or commits not on any remote, when a poll runs, then the worktree is kept and the issue gets one comment naming the path. The comment carries the hidden marker `<!-- shipit-factory:worktree-kept -->`, and the factory doesn't post it again while one with that marker exists.
- End-to-end test: `factory/e2e/cleanup.e2e.test.ts`: three `in-review` issues with worktrees; fake `gh` reports PRs merged, closed, merged-but-dirty → first two worktrees gone and pruned, closed one commented; dirty one kept with one marker comment across two polls
- Unit tests: F4.1, F4.2, F4.3
- Touches: `factory/src/cleanup.ts` (NEW), `factory/src/worktree.ts`, `factory/src/poll.ts`
- Builds: `GitHub.linkedPr`, `GitHub.hasCommentWithMarker`
- Owner: Blaise1030 · Shared seams: `factory/src/poll.ts`
- Not in this slice: none
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 8: Config validation and repo health

- Tracker: <id>
- Depends on: 1
- Flow: Owner edits shipit.yml and starts the factory → it watches the listed repos with those labels, or refuses to start, or skips a repo that isn't ready, and says why
- Acceptance criteria:
  - F5.7 (added at planning): Given a watched repo that is `needs /shipkit init` (F5.5), `missing labels` (F5.6) or `label mismatch` (F5.4), when `shipit-factory start` runs, then it prints that state for the repo instead of `watching`.
  - F5.2: Given a `shipit.yml` with an unknown key, a wrong type, or a missing required field, when `shipit-factory start` runs, then it exits non-zero, names each bad field with its path (for example `repos[1].path: required`), and starts nothing.
  - F5.3: Given custom label names in `labels:`, when the factory runs, then every label it reads or writes uses those names, and no `factory:*` default appears.
  - F5.4: Given a watched repo whose SDLC conventions doc (on the fetched default branch) names a ready or blocked label different from `shipit.yml`, when the factory starts, then that repo is `label mismatch`, showing both names, and none of its issues are claimed. Buildkit reads those two labels from the repo's own doc, so they must agree.
  - F5.5: Given a watched repo with no SDLC conventions doc linked from `AGENTS.md` or `CLAUDE.md` on the fetched default branch, when a poll runs, then none of its issues are claimed and the repo shows as `needs /shipkit init`. Buildkit would stop there anyway; this check only saves a build slot.
  - F5.6: Given a watched repo missing any configured label on GitHub, when the factory starts, then the repo shows as `missing labels` with each name, and none of its issues are claimed. `shipit-factory labels` creates them for every watched repo and prints each one created.
- End-to-end test: `factory/e2e/config-health.e2e.test.ts`: bad config → exit non-zero with field paths; good config with four repos (healthy, no SDLC doc, mismatched labels, missing labels) and custom label names → `start` prints the four states, only the healthy repo's issue is claimed, fake `gh` saw only custom names; `labels` → creates the missing ones
- Unit tests: F5.2, F5.3, F5.4, F5.5, F5.6, F5.7
- Touches: `factory/src/config.ts`, `factory/src/repoHealth.ts` (NEW), `factory/src/cli.ts`, `factory/src/poll.ts`, `README.md` (`labels` command)
- Builds: `loadConfig` errors, `GitHub.missingLabels`, `GitHub.createLabels`, `shipit-factory labels`
- Owner: Blaise1030 · Shared seams: `factory/src/poll.ts`
- Not in this slice: editing config from a UI (part 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 9: See what the factory is doing

- Tracker: <id>
- Depends on: 4, 6, 8
- Flow: Owner runs shipit-factory status → sees each repo's running, queued, blocked and in-review issues
- Acceptance criteria:
  - F6.1: Given a running factory, when `shipit-factory status` runs, then it prints per repo its state and the issues that are running (with elapsed time and log path), queued (in order), blocked and in review, each with its number and title.
  - F6.2: Given no factory process is running (no `~/.shipit/status.json`, or its `pid` isn't alive), when `shipit-factory status` runs, then it says the factory isn't running and exits non-zero.
  - F6.3 (added at planning): Given a factory is already running (`~/.shipit/status.json` holds a live `pid`), when `shipit-factory start` runs, then it says so, exits non-zero, and claims nothing.
- End-to-end test: `factory/e2e/status.e2e.test.ts`: `start` in the background with one running, one queued, one blocked, one in-review issue → `status` lists each under its heading; a second `start` → refuses, exits non-zero, claims nothing; stop the factory → `status` says not running, exits non-zero
- Unit tests: F6.1, F6.2, F6.3
- Touches: `factory/src/status.ts` (NEW), `factory/src/cli.ts`, `factory/src/poll.ts`, `README.md` (`status`)
- Builds: `~/.shipit/status.json`, `shipit-factory status`, the single-instance check; queued order comes from slice 6's `queue.ts`
- Owner: Blaise1030 · Shared seams: `factory/src/poll.ts`
- Not in this slice: a JSON or HTTP status for the UI (part 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Criteria coverage

| Criterion | Slice | | Criterion | Slice |
|---|---|---|---|---|
| F1.1 | 1 | | F4.1 | 7 |
| F1.2 | 1 | | F4.2 | 7 |
| F1.3 | 1 | | F4.3 | 7 |
| F1.4 | 3 | | F5.1 | 1 |
| F1.5 | 1 | | F5.2 | 8 |
| F1.6 | 1 | | F5.3 | 8 |
| F2.1 | 4 | | F5.4 | 8 |
| F2.2 | 4 | | F5.5 | 8 |
| F2.3 | 4 | | F5.6 | 8 |
| F2.4 | 5 | | F6.1 | 9 |
| F3.1 | 6 | | F6.2 | 9 |
| F3.2 | 6 | | F7.1 | 2 |
| F3.3 | 6 | | F7.2 | 2 |
| F3.4 | 5 | | F7.3 | 2 |
| F5.7 | 8 | | F7.4 | 2 |
| F6.3 | 9 | | | |

31 criteria, each in exactly one slice.

## Deployment

Merge only: merging to `main` releases the plugin (slice 2's skill change). The factory runs from your local clone: `git pull`, then `npm install` in `factory/` (the README says so). Don't point the factory at real repos until slice 2 is merged and the plugin updated, or runs stall at buildkit's questions until they time out.
