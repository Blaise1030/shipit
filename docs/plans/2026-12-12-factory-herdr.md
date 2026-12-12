# Factory: run builds in herdr: slice plan

- Status: draft
- Spec: [docs/specs/2026-12-12-factory-herdr.md](../specs/2026-12-12-factory-herdr.md)
- Parent: none yet (filed on approval)

```mermaid
flowchart LR
  S1[1 · A ready issue is built in herdr (walking skeleton)] --> S2[2 · Watch a run's state]
  S1 --> S3[3 · The old Terminal is gone]
  S2 --> S3
```

Install herdr (`brew install herdr`) **before merging slice 1**: after it the factory refuses to run without herdr. This plan supersedes requests-sidebar slice 4 (agent sessions). `buildit`'s "End with exactly one Report line" is kept as the content of the report file. Risks for `/security-review`: the `~/.claude.json` trust write and its guard (F2.1, F2.3), the report and prompt file paths, the `herdr` argv, and issue text reaching an agent through the prompt file. Slice 1 is large (a new module, a fake herdr and a migration of the loop's e2e specs): the builder may split the migration into its own PR if it exceeds review size, but the flow is not complete until both land.

## Slice 1: A ready issue is built in herdr and ends in a PR (walking skeleton)

- Tracker: none yet
- Depends on: none
- Flow: Owner labels an issue ready → the factory builds it in a herdr tab in its worktree → a PR opens and the issue moves on, exactly as before; a blocked agent shows in `shipit-factory status`
- Acceptance criteria:
  - F1.1: Given a claimed issue, then the runner, in order: (1) records the worktree as trusted for Claude (F2.1); (2) deletes any old report file for the issue; (3) creates the repo's herdr workspace if it is missing and a tab for the issue with `--cwd` the worktree; (4) runs `agent start` for `claude` with the configured `allowedTools` plus a write permission for that run's report file only; (5) writes the stage prompt to `<logDir>/<repo>/issue-<n>.<stage>.prompt.md` and sends one short line telling the agent to read that file and follow it (no issue text goes through `argv` or the terminal's input). The tab's title is `shipit <repo>#<issue>`. The runner never spawns `claude` itself.
  - F1.2: Given a run, then it ends at the first of: the report file holds a valid report line, or `runTimeoutMinutes` passes (`timedOut`). There is no rule that ends a run because the agent is `idle`: herdr can show `idle` while a dialog waits, so the timeout is the backstop, and an idle agent with no report shows as `idle` on the dashboard for the owner to see. The report file is `<logDir>/<repo>/issue-<n>.<stage>.report` (outside the worktree, so it never makes the worktree "unsaved work", and the stage in the name keeps a late write from an old agent out of a new run). It is checked every 2 seconds, and counts only when its last non-empty line is complete (ends with a newline) and is one report line as `stages.ts` reads it today. The agent writes it as its last act. It is never read from terminal text.
  - F1.3: Given a run that ended, then its tab is closed (a failed close is logged and does not change the result), and the run's transcript (`agent read --source recent`, best effort) is saved as the run's `logFile` in `logDir`. `RunResult.failed` carries `exitCode: null`. The "Log:" lines of blocked comments and `shipit-factory status` name that file as before (while a run is going it does not exist yet, and `status` says so). The transcript is the pane's recent output, so a long run's log can be cut at herdr's limit; the file says when it was. `budgetUsd` is deprecated in `config.ts` with a warning.
  - F1.4: Given `herdr` missing, older than the minimum version (0.9.5), its server stopped, or `agent start` failing, then the run is `failed` with herdr's message and the poll carries on. At start, `shipit-factory start` says so with the install command and starts no runs.
  - F1.5: Given a run whose agent is `blocked` (a trust, permission or tool dialog), then the issue shows `needs you` with the reason `agent needs input in herdr` and the command to open it; the timeout keeps running; answering in herdr lets the run continue. The reason shows in `shipit-factory status` and as the `blocked` node's wait text in `/api/state` (the dashboard already renders it), and the prompt line "A tool you need being refused is a blocker" is reworded to say the agent will ask in the pane and should wait there. A blocked run holds its concurrency slot until the timeout, when it is `timedOut`, its tab closed and the owner's pending answer lost. `concurrency` and the per-repo limit are otherwise unchanged.
  - F1.6: Given the factory restarts while a run is in flight, then at startup it closes every herdr tab whose title starts with `shipit ` (its own; the owner's tabs have other titles) and runs each `building` issue again from its stage's resume rules (factory-loop F3.4), so there is never a second factory agent in a worktree. `cleanup.ts` also closes an issue's tab before it removes the worktree. While a run is active, the Terminal refuses a session in that worktree (it uses the runner's list of active runs, since a run is no longer a child process).
  - F1.7: Given `budgetUsd` is set, then herdr runs ignore it, and start prints one line saying so.
  - F2.1: Given a worktree the factory created (its real path is under `worktreeRoot`, after resolving symlinks and `..`), then before the run its path is added to `~/.claude.json` as trusted: read the file, add the one key, write a temp file with the same mode and rename it over the original, then read it back and check the key; and check again right before `agent start`. A missing file is created with only that key. A file that does not parse fails the run (`failed`, "cannot read ~/.claude.json") and is never rewritten. Every other key is kept.
  - F2.2: Given `allowedTools`, then it is passed to the agent as in `claudeArgs` today. A tool outside it makes the agent wait for an answer rather than refuse (see What I checked); the run then ends by F1.5 or the timeout, with the owner able to answer in herdr.
  - F2.3: Given trust lets Claude run a project's hooks and MCP servers, then the worktree is trusted only if `.claude/settings.json`, `.claude/settings.local.json`, `.claude/hooks` and `.mcp.json` are the same as on the repo's default branch (`git diff --quiet origin/<default> --`); if not, the run is `blocked` with `worktree changes Claude project settings: review it before it runs` and nothing is trusted.
- End-to-end test: factory/e2e/herdr-build.e2e.test.ts. The harness gets a fake `herdr` that launches the fake `claude` in a pty-less child and writes its report line to the report file the prompt names; the existing loop e2e specs (`ready-to-pr`, `blocked`, `stage-failures`, `resume`, `queue`, …) are migrated to assert on the fake herdr's calls instead of `calls("claude")`, `claudePeak` and exit codes, and the plan lists each migrated spec in the PR. Scenarios: ready issue → worktree trusted in a temp `~/.claude.json` (other keys kept; corrupt file → `failed`; a path outside `worktreeRoot` refused) → tab `shipit <repo>#<n>`, agent started with `allowedTools` plus the report write → prompt file read → `DONE: PR …` → PR recorded, tab closed, transcript saved; working then idle with a dialog pending and no report → the run is NOT failed (timeout is the only end); a never-ending run → `timedOut`; a `blocked` agent → `shipit-factory status` shows the reason and open command and the slot stays held; a branch changing `.claude/settings.json` → `blocked`, nothing trusted; herdr missing or too old → start says so, no runs, `building` issues left as they are and the poll resumes once herdr is there; a restart mid-run → every `shipit ` tab closed and the issue run once more; a late write to an old stage's report is ignored; a prompt with quotes and newlines arrives intact in the prompt file; a hung herdr call times out; `budgetUsd` set → one line at start.
- Unit tests: F1.1 to F1.7, F2.1, F2.2, F2.3, one each, plus: argv and JSON shapes of `herdr.ts` against fixtures recorded from real herdr 0.9.5 (version parse 0.9.5 vs 0.9.10), the report parse (last complete line; partial line ignored), the 2-second poll with an injectable clock
- Touches: `factory/src/herdr.ts` (new), `runner.ts`, `stages.ts`, `blocked.ts`, `status.ts`, `poll.ts`, `cleanup.ts`, `resume.ts`, `config.ts`, `terminal.ts` (its refusal uses the active-run list), `factory/e2e/harness/`, `factory/AGENTS.md`
- Builds: the herdr runner, the report file and prompt file, the trust write and its guard
- Owner: the factory
- Not in this slice: the dashboard state (slice 2) and the removal of the old terminal (slice 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (run suites one at a time when the machine's load is high), `/security-review` is clean for the `factory/` change, and the PR links this item. Slice 1 also: a manual smoke against real herdr 0.9.5 (build one issue in a scratch repo)

## Slice 2: Watch a run's state in the dashboard

- Tracker: none yet
- Depends on: 1; merge after requests-sidebar slices 2 and 3 are merged or rebase onto them (same sidebar files, not a flow dependency)
- Flow: Owner opens the dashboard → each request row shows its agent's state, and its page has the command to open that run in herdr
- Acceptance criteria:
  - F3.1: Given a request with a run, then its row in the sidebar shows the agent's state (`working`, `blocked`, `idle`) beside the loop's mark (the mark of the requests-sidebar spec), and `blocked` adds the `needs you` badge.
  - F3.2: Given the request's page, then its Agent area shows the state and the command to open that tab in herdr (with a copy button). It starts nothing: sessions the owner wants are started in herdr itself.
  - F3.3: Given a page reload or a factory restart, then the states are read from herdr again and no session is lost.
- End-to-end test: factory/ui/e2e/herdr-state.spec.ts with the fake herdr: a running build shows `working` on its row, a blocked one shows `needs you`, the page shows the open command and its copy button copies it; reload the page and restart the factory → the states return from herdr.
- Unit tests: F3.1, F3.2, F3.3, one each
- Touches: `factory/ui/src/` (`AppSidebar.tsx`, `RequestPage.tsx`), `factory/src/api.ts` (agent state per request in `/api/state`)
- Builds: the row's agent state
- Owner: the factory
- Not in this slice: removal of the old terminal (slice 3)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (run suites one at a time when the machine's load is high), `/security-review` is clean for the `factory/` change, and the PR links this item. Slice 1 also: a manual smoke against real herdr 0.9.5 (build one issue in a scratch repo)

## Slice 3: The old Terminal is gone

- Tracker: none yet
- Depends on: 1, 2
- Flow: Owner opens the dashboard → there is no Terminal page or item; the factory no longer ships its own terminal
- Acceptance criteria:
  - F4.1: Given the change is complete, then `node-pty`, `ws`, `xterm`, the terminal routes and websocket, the Terminal page and item, `folderRepos` and `folderIssues` (if added), and the `connect-src` and `style-src 'unsafe-inline'` additions to the page security policy (factory-terminal) are gone, and `npm run build:ui` still prints the bundle under 300 KB.
- End-to-end test: factory/ui/e2e/no-terminal.spec.ts: no Terminal item or page and no websocket route; `npm run build:ui` stays under 300 KB (the old terminal e2e and unit specs, including `terminal-worktree.e2e.test.ts`, `terminal.spec.ts` and `terminal-model.spec.ts`, are deleted).
- Unit tests: F4.1 (nothing of the old terminal is imported or served), one
- Touches: `factory/src/terminal.ts`, `server.ts` (the `upgrade` wiring and `closeAll`), `cli.ts` (signal-time close), `api.ts`, `Terminal.tsx`, `package.json` files (`node-pty`, `ws`, xterm), the page security policy
- Builds: the removal
- Owner: the factory
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (run suites one at a time when the machine's load is high), `/security-review` is clean for the `factory/` change, and the PR links this item. Slice 1 also: a manual smoke against real herdr 0.9.5 (build one issue in a scratch repo)

## Deployment

Merge only: the factory runs locally from this repo. Before merging slice 1, install herdr; after the last merge, restart the daemon. No plugin version bump (the owner's release).
