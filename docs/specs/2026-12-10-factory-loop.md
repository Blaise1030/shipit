# Factory loop and queue

- Status: draft
- Tracker: none yet (the parent issue is created at plan time)
- Areas: `factory/` (NEW, with its own `factory/AGENTS.md`), `skills/buildkit/SKILL.md`, `docs/conventions/ai-sdlc.md`, `docs/conventions/verification.md`, `docs/conventions/testing.md`, `README.md` (a short Factory section: what it does, setup, `start`, `status`)
- Cost: $unknown · model opus · review opus · generated 2026-12-10
- Part 1 of 3. Part 2: intake, questions and approvals. Part 3: UI and graph (React + shadcn/ui). Both build on the config and labels defined here.

## Problem

Today every `/buildkit` run starts by hand in a terminal session. You open a session, type `/buildkit #N`, wait at the merge gate, and remove the worktree afterwards. The skill already does the hard parts without help. It sizes the work, builds test-first, reviews, opens the PR, claims the issue, marks it blocked, and ends with one `DONE`/`BLOCKED` line when an orchestrator calls it (`skills/buildkit/SKILL.md` § Report, § Always; `build.md` step 2). What's missing is something that starts those runs from GitHub labels, without anyone driving each one, across several repos, a few at a time, and that removes the worktree once the PR is done.

## Who writes what

The factory starts runs and cleans up. Buildkit keeps everything it already does. Nothing is written twice.

| Event | Factory writes | Buildkit writes (unchanged) |
|---|---|---|
| Claim | adds `building`, removes `ready` and any `blocked`. No comment | its usual claim comment naming the branch |
| Run ends `DONE: PR <url>` | removes `building`, adds `inReview` | the PR, linked with `Closes #<n>` |
| Run ends `BLOCKED: …` | removes `building` | `blocked` label and the blocker comment |
| Run fails, times out or ends without a report | removes `building`, adds `blocked`, one comment with the reason and the log path | nothing (it couldn't) |
| PR merged or closed | removes `inReview`, removes the worktree | nothing |

## Flows

Every flow is observable through GitHub (labels, comments, PRs), the `shipit-factory` CLI, or the files on disk.

### F1: A ready issue becomes a PR
`Owner adds the ready label to an issue in a watched repo → when a build slot is free, the factory claims it and runs /buildkit in a worktree, and the issue ends up linked to a ready-for-review PR`

Acceptance criteria:
- F1.1: Given a watched repo with an open issue labelled `ready` and a free slot, when a poll runs, then the issue has the `building` label and no longer has `ready` or `blocked`.
- F1.2: Given a claimed issue with no worktree yet, when its run starts, then a git worktree exists at `<worktreeRoot>/<owner>-<repo>/issue-<n>`, detached at the tip of the repo's default branch as fetched in that poll. If the worktree already exists, the run reuses it unchanged.
- F1.3: Given a claimed issue, when its run starts, then `claude -p --output-format stream-json` runs in the worktree with the prompt `/buildkit #<n>`, the model flags from F1.4, and the orchestrator line from § Approach. It also gets `--allowedTools` with the configured list, plus `--max-budget-usd` when `budgetUsd` is set.
- F1.4: Given a claimed issue, when its run starts, then each model flag comes from the first that sets it: a `Models:` line in the issue body (`Models: build <b> · review <r>`, either half optional), then the repo's `models` in `shipit.yml`, then the top-level `models`. A model set nowhere gets no flag, so buildkit falls back to the repo's `Models` rule and then the session model. The factory passes names through as written, and buildkit rejects unknown ones (the run ends `BLOCKED`).
- F1.5: Given a running build, when the stream's final result ends with a line starting `DONE: PR <url>`, then the issue has `inReview` and no longer has `building`.
- F1.6: Given any run, when it ends, then its full stream is in `<logDir>/<owner>-<repo>/issue-<n>-<UTC timestamp>.jsonl`.

### F2: A run that can't finish is blocked, not lost
`A run ends BLOCKED, fails or times out → the issue shows the blocked label and why, and the factory moves on`

Acceptance criteria:
- F2.1: Given a running build, when the final result ends with a line starting `BLOCKED:`, then the factory removes `building` and writes no label or comment of its own.
- F2.2: Given a running build, when `claude` exits non-zero, or exits without a final `DONE:` or `BLOCKED:` line (including a budget stop), then the issue has `blocked` and no longer has `building`, and it gets one comment with the exit code, the last 20 lines of the final result text and the log path.
- F2.3: Given a running build, when it has run longer than `runTimeoutMinutes`, then the process is stopped and the issue is blocked as in F2.2 with the reason `timed out after <m> minutes`. Each run, including a resumed one, gets the full timeout.
- F2.4: Given a blocked issue, when the owner adds `ready` again, then the next poll with a free slot claims it as in F1.1 and runs it in its existing worktree (F1.2). Buildkit's State table picks up from the branch or PR already there, so no commit is lost.

### F3: The queue runs a few at a time
`Owner labels more issues than there are slots → they build oldest first, never more than the limit at once`

Acceptance criteria:
- F3.1: Given `concurrency: N` and more than N ready issues across all watched repos, when polls run, then at most N runs are active at any moment.
- F3.2: Given more ready issues than free slots, when a slot frees, then the next one claimed is the oldest open ready issue by creation time, across all repos.
- F3.3: Given ready issues waiting for a slot, when a poll runs, then their labels are unchanged.
- F3.4: Given the factory starts while issues carry `building` and no run is active for them, when the first poll runs, then each is run again as in F1.3 in its existing worktree, counted against the limit.

### F4: Worktrees go away after the PR is done
`Owner merges or closes the PR → on the next poll the worktree is removed`

Acceptance criteria:
- F4.1: Given an issue with `inReview` whose PR is merged, when a poll runs, then the worktree is removed, `git worktree prune` runs in that repo, and `inReview` is removed.
- F4.2: Given an issue with `inReview` whose PR is closed without merging, when a poll runs, then the same happens as in F4.1, and the issue gets one comment: `PR closed without merge; worktree removed. Add <ready> to try again.`
- F4.3: Given such an issue whose worktree has uncommitted changes or commits not on any remote, when a poll runs, then the worktree is kept and the issue gets one comment naming the path. The comment carries the hidden marker `<!-- shipit-factory:worktree-kept -->`, and the factory doesn't post it again while one with that marker exists.

### F5: Configuration in `shipit.yml`
`Owner edits shipit.yml and starts the factory → it watches the listed repos with those labels, models and limits, or refuses to start and says why`

Acceptance criteria:
- F5.1: Given a valid `shipit.yml`, when `shipit-factory start` runs, then it prints each watched repo with its state (`watching`, `needs /shipkit init`, `missing labels`, `label mismatch`), the labels, the concurrency limit and the poll interval, then polls every `pollIntervalSeconds`.
- F5.2: Given a `shipit.yml` with an unknown key, a wrong type, or a missing required field, when `shipit-factory start` runs, then it exits non-zero, names each bad field with its path (for example `repos[1].path: required`), and starts nothing.
- F5.3: Given custom label names in `labels:`, when the factory runs, then every label it reads or writes uses those names, and no `factory:*` default appears.
- F5.4: Given a watched repo whose SDLC conventions doc (on the fetched default branch) names a ready or blocked label different from `shipit.yml`, when the factory starts, then that repo is `label mismatch`, showing both names, and none of its issues are claimed. Buildkit reads those two labels from the repo's own doc, so they must agree.
- F5.5: Given a watched repo with no SDLC conventions doc linked from `AGENTS.md` or `CLAUDE.md` on the fetched default branch, when a poll runs, then none of its issues are claimed and the repo shows as `needs /shipkit init`. Buildkit would stop there anyway; this check only saves a build slot.
- F5.6: Given a watched repo missing any configured label on GitHub, when the factory starts, then the repo shows as `missing labels` with each name, and none of its issues are claimed. `shipit-factory labels` creates them for every watched repo and prints each one created.

### F6: See what the factory is doing
`Owner runs shipit-factory status → sees each repo's running, queued, blocked and in-review issues`

Acceptance criteria:
- F6.1: Given a running factory, when `shipit-factory status` runs, then it prints per repo its state and the issues that are running (with elapsed time and log path), queued (in order), blocked and in review, each with its number and title.
- F6.2: Given no factory process is running (no `~/.shipit/status.json`, or its `pid` isn't alive), when `shipit-factory status` runs, then it says the factory isn't running and exits non-zero.

## Approach

A single Node process (TypeScript) in `factory/`. Each poll reads state from GitHub through `gh`, starts or finishes `claude -p` child processes, and writes labels and comments back. GitHub holds the state, so a restart loses nothing (F3.4). The only local files are `shipit.yml`, run logs, worktrees and `~/.shipit/status.json`, which is written each poll. Config is read once at start: restart to change it. The factory reimplements none of buildkit. It starts the skill, reads its final Report line and cleans up.

Rejected:
- **Shell loop under `launchd`**: hard to test, can't host part 3's UI, and label handling across many repos gets fragile in shell.
- **Claude Agent SDK runner**: finer control, but it re-wraps what `claude -p` plus the skill already does, at about twice the code.
- **Local database for the queue**: a second source of truth that can drift from GitHub. Issue creation time gives the order from one `gh issue list` call per repo.
- **`claude --worktree`**: it doesn't let the factory choose the path or detach at the fetched tip, and the factory needs both to find the worktree again (F2.4, F3.4, F4).
- **Live config reload**: restarting is cheap and safe (F3.4). Part 3 can restart the loop when the UI saves settings.

**Setup** (in the README's Factory section):
- `cd factory && npm install && npm link` puts `shipit-factory` on `PATH`. The plugin marketplace doesn't install it. The plugin version bump in a release covers the skill change only.
- `gh` signed in with the `repo` scope. `claude` on `PATH`, signed in.
- Each watched repo has a local clone and has run `/shipkit init`.

**Orchestrator line** (reused from `skills/shipkit/templates/slice-prompt.md`): `You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.` Followed by: `You are in an isolated worktree for this item. Use buildkit's State table to pick up any branch or PR that already exists; otherwise create the item's branch here under the project's rules. A tool you need being refused is a blocker. End with exactly one Report line.`

**Buildkit change** (CHANGED `skills/buildkit/SKILL.md`). Today only "When `/shipkit` calls buildkit on a slice" skips asking. That rule becomes "when an orchestrator calls buildkit" (the orchestrator line above), with every stop that would ask a human mapped to a report:

| Buildkit would… | Under an orchestrator |
|---|---|
| Size check says too big, offer `/shipkit` | `BLOCKED: too big, <n> outcomes (<list>); run /shipkit #<n>` |
| Propose criteria and wait for confirmation | `BLOCKED: criteria unclear; proposed: <Given/When/Then…>` |
| Ask for a missing project rule | `BLOCKED: missing rule <name>` |
| Ask the human to merge | `DONE: PR <url>; …` (unchanged) |

A `/shipkit` slice keeps its existing skip of the size check (`Size check: shipkit slice → OK, one PR`). A factory run has no such guarantee, so it does the size check.

**Tool allowlist, honestly.** `--allowedTools` stops the run from editing outside what's listed or calling unlisted commands, but `Bash(node:*)` and `Bash(npx:*)` can run any code. The worktree isn't a sandbox: a run can do anything your user account can. A refused tool doesn't end the run. Buildkit is told to treat it as a blocker, and a run that ends without a report is blocked by F2.2.

```yaml
# ~/.shipit/shipit.yml (NEW). Path overridable with --config.
pollIntervalSeconds: 60
concurrency: 3
runTimeoutMinutes: 90
budgetUsd: 10                     # optional; passed as --max-budget-usd
worktreeRoot: ~/.shipit/worktrees
logDir: ~/.shipit/logs
models:                           # optional; unset = no flag (buildkit decides)
  build: sonnet
  review: opus
labels:                           # optional; these are the defaults
  ready: factory:ready            # must match each repo's SDLC doc (F5.4)
  blocked: factory:blocked        # must match each repo's SDLC doc (F5.4)
  building: factory:building
  inReview: factory:in-review
allowedTools: [Read, Edit, Write, Glob, Grep, Agent, Skill, "Bash(git:*)", "Bash(gh:*)", "Bash(node:*)", "Bash(npm:*)", "Bash(npx:*)"]
repos:
  - github: Blaise1030/shipit     # owner/name
    path: ~/Developer/shipit      # local clone; worktrees are made from it
    models: { build: haiku }      # optional per-repo override
```

```ts
// factory/src/config.ts (NEW)
interface Models { build?: string; review?: string }   // names pass through; buildkit validates
interface FactoryConfig {
  pollIntervalSeconds: number;
  concurrency: number;
  runTimeoutMinutes: number;
  budgetUsd?: number;
  worktreeRoot: string;
  logDir: string;
  models: Models;
  labels: { ready: string; blocked: string; building: string; inReview: string };
  allowedTools: string[];
  repos: { github: string; path: string; models?: Models }[];
}
function loadConfig(path: string): { ok: true; config: FactoryConfig } | { ok: false; errors: string[] };

// factory/src/github.ts (NEW). The only module that runs gh; tests put a fake gh on PATH.
interface Issue { number: number; title: string; body: string; createdAt: string }
interface GitHub {
  issuesWithLabel(repo: string, label: string): Promise<Issue[]>;          // one gh issue list call
  linkedPr(repo: string, issue: number): Promise<{ url: string; state: "OPEN" | "MERGED" | "CLOSED" } | null>;
  setLabels(repo: string, issue: number, add: string[], remove: string[]): Promise<void>;
  comment(repo: string, issue: number, body: string): Promise<void>;
  hasCommentWithMarker(repo: string, issue: number, marker: string): Promise<boolean>;
  missingLabels(repo: string, names: string[]): Promise<string[]>;
  createLabels(repo: string, names: string[]): Promise<void>;              // only from `shipit-factory labels`
}

// factory/src/runner.ts (NEW). The only module that spawns claude; tests put a fake claude on PATH.
interface RunRequest { repo: string; issue: number; worktree: string; models: Models }
type RunResult =
  | { kind: "done"; prUrl: string }
  | { kind: "blocked"; line: string }
  | { kind: "failed"; exitCode: number | null; tail: string[] }
  | { kind: "timedOut"; minutes: number };
function startRun(req: RunRequest, cfg: FactoryConfig): { result: Promise<RunResult>; logFile: string; stop(): void };

// ~/.shipit/status.json (NEW, internal; part 3 defines any public shape)
// { pid, startedAt, lastPollAt, repos: [{ github, state, running[], queued[], blocked[], inReview[] }] }

// factory/src/cli.ts (NEW)
// shipit-factory start [--config <path>]
// shipit-factory status
// shipit-factory labels [--config <path>]
```

**Conventions, updated by the first slice:** `verification.md` gains the factory's typecheck, unit and end-to-end commands. `ai-sdlc.md`'s Labels row gains `building` and `in-review`, and its Area conventions row points at `factory/AGENTS.md`. `testing.md` follows the answer to open question 1.

## Out of scope

- Turning a request into an issue, question issues, approvals, planning into sub-issues (part 2).
- Any UI, a public status API, and editing `shipit.yml` from a UI (part 3).
- Running anywhere but your own machine, or as a background service (`launchd`). You start it in a terminal for now.
- Merging. The factory never merges, and pushes nothing itself.
- Repos without a local clone. The factory doesn't clone.

## Open questions

1. **End-to-end tests for a CLI.** Part 1 has no UI, so its end-to-end tests would drive `shipit-factory` against a fake `gh` and a fake `claude` on `PATH` and a real local git repo, using Vitest in `factory/e2e/`. Today `testing.md` says Playwright for factory e2e. **Recommend:** Vitest for CLI e2e in `factory/e2e/`, with Playwright kept for part 3's UI. Update `testing.md` to say so.
2. **`/shipkit` and the factory on the same label.** This repo's ready label (`factory:ready`) is also what `/shipkit` uses to mark slices ready. In a watched repo, the factory would claim a slice before or while `/shipkit` dispatches it locally. **Recommend:** in a watched repo, the factory is the builder. Part 2 has `/shipkit` leave ready slices to the factory, and until then don't run `/shipkit` dispatch in a watched repo.
3. **Default allowlist.** The list above lets runs use git, gh, node and npm, edit files, and start subagents and skills. As § Approach says, node and npx mean it isn't a hard boundary. **Recommend:** use it as the default, and widen it in `shipit.yml` when a repo needs more (for example `Bash(pnpm:*)`).

## Release notes

New: `shipit-factory`, a local loop that builds GitHub issues labelled `factory:ready` into ready-for-review PRs with `/buildkit`, a few at a time across your repos, and removes each worktree once the PR is merged or closed. Settings live in `~/.shipit/shipit.yml`.
