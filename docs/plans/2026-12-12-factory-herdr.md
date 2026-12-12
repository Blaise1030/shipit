# Factory: run builds in herdr: slice plan

- Status: draft
- Spec: [docs/specs/2026-12-12-factory-herdr.md](../specs/2026-12-12-factory-herdr.md)
- Parent: none yet (filed on approval)

```mermaid
flowchart LR
  S1[1 · A ready issue is built in herdr (walking skeleton)] --> S2[2 · Watch a run's state; old terminal gone]
  X[requests-sidebar slices 2 and 3] --> S2
```

Slice 1 touches the factory's back end and can start now. Slice 2 waits for slice 1 and for requests-sidebar slices 2 and 3 (it edits the same sidebar and request page). This plan supersedes requests-sidebar slice 4 (agent sessions) and its F3.3 and F4.1 to F4.4; that plan marks it so. `buildit`'s "End with exactly one Report line" is kept as the content of the report file.

## Slice 1: A ready issue is built in herdr and ends in a PR (walking skeleton)

- Tracker: none yet
- Depends on: none
- Flow: Owner labels an issue ready → the factory builds it in a herdr tab in its worktree → a PR opens and the issue moves on, exactly as before
- Acceptance criteria:
  - F1.1: Given a claimed issue, then the runner, in order: (1) records the worktree as trusted for Claude (F2.1); (2) deletes any old report file for the issue; (3) creates the repo's herdr workspace if it is missing and a tab for the issue with `--cwd` the worktree; (4) runs `agent start` for `claude` with the configured `allowedTools`; (5) sends the stage prompt. The runner never spawns `claude` itself.
  - F1.2: Given a run, then it ends at the first of: the report file holds a valid report line (the run's result, as `stages.ts` reads it today); the agent has been seen `working` and then `idle` with no valid report within 60 seconds (`failed`, with the last 20 lines of `agent read`); `runTimeoutMinutes` passes (`timedOut`). The report is a file the prompt tells the agent to write as its last act, at `<logDir>/<repo>/issue-<n>.report` (outside the worktree, so it never makes the worktree "unsaved work" and a resumed worktree can't carry a stale one). It is never read from terminal text.
  - F1.3: Given a run that ended, then its tab is closed, and the run's transcript (`agent read --source recent`, best effort) is saved as the run's `logFile` in `logDir`. `RunResult.failed` carries `exitCode: null`. The "Log:" lines of blocked comments and `shipit-factory status` show that file as before.
  - F1.4: Given `herdr` missing, older than the minimum version (0.9.5), its server stopped, or `agent start` failing, then the run is `failed` with herdr's message and the poll carries on. At start, `shipit-factory start` says so with the install command and starts no runs.
  - F1.5: Given a run whose agent is `blocked` (a trust, permission or tool dialog), then the issue shows `needs you` with the reason `agent needs input in herdr` and the command to open it; the timeout keeps running; answering in herdr lets the run continue. A blocked run holds its concurrency slot, and `concurrency` and the per-repo limit are otherwise unchanged.
  - F1.6: Given the factory restarts while a run is in flight, then at startup it closes any tab it made for a `building` issue and runs that issue again from its stage's resume rules (factory-loop F3.4), so there is never a second agent in a worktree.
  - F1.7: Given `budgetUsd` is set, then herdr runs ignore it, and start prints one line saying so.
  - F2.1: Given a worktree the factory created (a path under `worktreeRoot`), then before the run its path is added to `~/.claude.json` as trusted (a read-modify-write that keeps every other key, done under a lock and skipped if already set). The factory trusts no other folder.
  - F2.2: Given `allowedTools`, then it is passed to the agent as in `claudeArgs` today. A tool outside it makes the agent wait for an answer rather than refuse (see What I checked); the run then ends by F1.5 or the timeout, with the owner able to answer in herdr.
- End-to-end test: factory/e2e/herdr-build.e2e.test.ts with the fake `herdr` (and the fake `claude` writing the report file): a ready issue → worktree trusted in a temp `~/.claude.json` (other keys kept) → tab created, agent started with `allowedTools`, prompt sent → the report file `DONE: PR …` → PR recorded, tab closed, transcript saved as the log; then idle without a report → `failed` with the last 20 lines; a never-ending run → `timedOut`; a `blocked` agent → the issue shows `needs you` with the open command and the slot stays held; herdr missing or too old → start says so, no runs; a restart mid-run → the old tab is closed and the issue runs once more; `budgetUsd` set → one line at start. The existing loop e2e specs pass unchanged on the fake.
- Unit tests: F1.1 to F1.7 and F2.1, F2.2, one each (`herdr.ts` argv, report file read, idle-without-report rule, trust write with a lock and other keys kept)
- Touches: `factory/src/herdr.ts` (new), `runner.ts`, `stages.ts`, `blocked.ts`, `status.ts`, `poll.ts`, `config.ts`, `factory/e2e/harness/` (fake herdr and fake claude), `factory/AGENTS.md`
- Builds: the herdr runner, the report file, the trust write
- Owner: the factory
- Not in this slice: the dashboard state and the removal of the old terminal (slice 2)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (run suites one at a time when the machine's load is high), `/security-review` is clean for the `factory/` change, and the PR links this item

## Slice 2: Watch a run's state in the dashboard; the old terminal is gone

- Tracker: none yet
- Depends on: 1, and the requests-sidebar slices 2 and 3 merged
- Flow: Owner opens the dashboard → each request row shows its agent's state, and its page has the command to open that run in herdr → the Terminal page is gone
- Acceptance criteria:
  - F3.1: Given a request with a run, then its row in the sidebar shows the agent's state (`working`, `blocked`, `idle`) beside the loop's mark (the mark of the requests-sidebar spec), and `blocked` adds the `needs you` badge.
  - F3.2: Given the request's page, then its Agent area shows the state and the command to open that tab in herdr (with a copy button). It starts nothing: sessions the owner wants are started in herdr itself.
  - F3.3: Given a page reload or a factory restart, then the states are read from herdr again and no session is lost.
  - F4.1: Given the change is complete, then `node-pty`, `ws`, `xterm`, the terminal routes and websocket, the Terminal page and item, `folderRepos` and `folderIssues` (if added), and the `connect-src` and `style-src 'unsafe-inline'` additions to the page security policy (factory-terminal) are gone, and `npm run build:ui` still prints the bundle under 300 KB.
- End-to-end test: factory/ui/e2e/herdr-state.spec.ts with the fake herdr: a running build shows `working` on its row, a blocked one shows `needs you`, the page shows the open command and its copy button copies it; reload the page and restart the factory → the states return from herdr; no Terminal item exists; `npm run build:ui` stays under 300 KB.
- Unit tests: F3.1, F3.2, F3.3, F4.1 (nothing from the old terminal is imported or served), one each
- Touches: `factory/ui/src/` (`AppSidebar.tsx`, `RequestPage.tsx`), `factory/src/api.ts` (the run states in `/api/state`), `terminal.ts` and `Terminal.tsx` (removed), `package.json` files (`node-pty`, `ws`, xterm), the page security policy
- Builds: the run-state read model and the removal
- Owner: the factory
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (run suites one at a time when the machine's load is high), `/security-review` is clean for the `factory/` change, and the PR links this item

## Deployment

Merge only: the factory runs locally from this repo. After the last merge, install herdr (`brew install herdr`) and restart the daemon.
