# Factory: run agents on herdr

- Status: draft
- Tracker: none yet (filed with the plan)
- Areas: `factory/src/runner.ts` (the only module that spawns `claude`), `factory/src/terminal.ts`, `factory/src/stages.ts` (report lines), `factory/src/config.ts`, `factory/src/poll.ts`, `factory/ui/src/Terminal.tsx` and the request page of [factory-requests-sidebar](2026-12-12-factory-requests-sidebar.md), `factory/e2e/harness/` (fake `claude`, new fake `herdr`), `factory/AGENTS.md`
- Part 8. Replaces slice 4 of the requests-sidebar plan and factory-terminal F2 to F3, and changes how `runner.ts` runs a build.

Terms: [herdr](https://herdr.dev) is a terminal server for coding agents (Apache 2.0). Its CLI drives a background server: `herdr workspace create`, `agent start`, `agent prompt --wait`, `agent get`, `agent read`. An agent's state is `idle`, `working` or `blocked`. A **run** is one `claude` invocation for one stage of one issue (as in [factory-loop](2026-12-10-factory-loop.md)). A **session** is a run or an owner-started agent, as a herdr pane.

## Problem

The factory runs `claude -p` as a hidden child process and keeps its own terminal (PTY, websocket, xterm). You cannot watch or steer a run, a page reload loses a session, and the factory carries terminal code and a loosened page security policy that herdr already provides.

## What I verified (2026-12-12, herdr 0.9.5, a throwaway session)

- `herdr server` runs with no window; `agent start --kind claude` launched Claude in a pane; `agent prompt … --wait` returned when it was idle; `agent read --source recent` returned its reply.
- A new folder stops Claude at its "trust this folder" prompt, and herdr reports `blocked`. `claude -p` skips that prompt, so every new worktree needs a fix (F2.3).
- Not yet checked: exit codes (a pane has none), cost limits, tool allowlists and the permission mode of an interactive run, and what herdr reports when `claude` crashes.

## Flows

```mermaid
flowchart LR
  Q[poll claims an issue] --> W[worktree] --> P[herdr pane + agent] --> R[report line] --> G[GitHub: PR, labels]
  P -. status .-> UI[dashboard: mark, Open in herdr]
```

### F1: A build runs as a herdr agent
`the poll claims a ready issue → its worktree gets a herdr pane running claude → the run ends with a report → the PR flow is unchanged`

- F1.1: Given a claimed issue and its worktree, when a run starts, then the runner creates (or reuses) one herdr workspace per repo and one tab per issue with `--cwd` the worktree, starts `claude` with `agent start`, and sends the stage's prompt with `agent prompt`. It never spawns `claude` itself.
- F1.2: Given a run, then it ends when its agent goes `idle` after the prompt (`agent wait`), and times out after `runTimeoutMinutes` (then the pane is closed). Its result is the one report line (`DONE`, `BLOCKED`, `QUESTIONS`, `AWAITING_APPROVAL`, `TRACKED`) as `stages.ts` defines, read from the file `.shipit/report` that the prompt tells the agent to write as its last act, never from the terminal's text. No file, or no valid line, is `failed` with the last 20 lines of `agent read`.
- F1.3: Given a run, then `herdr` being missing, its server not running, or `agent start` failing is a `failed` run with herdr's message, never a hang, and the poll carries on.
- F1.4: Given `agent_blocked` while a run is working (a permission or trust prompt), then the issue shows `blocked` with the reason `agent needs input in herdr` and an Open in herdr link; answering it in herdr resumes the run.
- F1.5: Given the 3-run and per-repo limits of the loop (`concurrency`), then they are unchanged.

### F2: Settings that `claude -p` gave for free
- F2.1: Given `allowedTools`, then the agent is started so it cannot use a tool outside the list, in the same way as today, or the run does not start (a decision, see Open questions 1).
- F2.2: Given `budgetUsd`, then the run is stopped when its cost passes it, or the setting is removed with a note in the release notes (see Open questions 2).
- F2.3: Given a new worktree, then it is trusted for Claude before the run starts, without the owner clicking, and without trusting any folder the factory did not create.

### F3: The dashboard shows and opens the session
- F3.1: Given a request with a run or an owner-started agent, then its row shows the agent's state from herdr (`working`, `blocked`, `idle`) next to the loop's mark, and a `blocked` agent adds the `needs you` badge.
- F3.2: Given the request's page, then its Agent area has **Start session** (model, folder as factory-terminal F2) which starts an agent the same way as F1.1 in a tab of that request's worktree, and **Open in herdr**, which opens herdr's own UI at that pane (`herdr attach` for the pane, shown as a command to copy when it cannot be opened from the browser).
- F3.3: Given the page is reloaded or the factory restarts, then running agents and their marks are still there, because they live in herdr.
- F3.4: Given the request's repo is stopped, or its issue finishes, then its tab is closed after cleanup (as `cleanup.ts` does for worktrees today), and a tab with a running agent holds the worktree like a session does now (factory-terminal F2.8).

### F4: Remove what herdr replaces
- F4.1: Given the change is complete, then `node-pty`, `ws`, `xterm`, the terminal websocket route, the `connect-src` and `style-src 'unsafe-inline'` additions to the page security policy, and the Terminal item and page are gone, and the bundle shrinks.
- F4.2: Given herdr is not installed, then `shipit-factory doctor` (or the start message) says so with the install command, and the factory does not start runs.

## Approach

`runner.ts` keeps its public shape (`startRun(req, cfg) → { result, logFile, stop }`) and changes its inside: a small `herdr.ts` wraps the CLI (fixed argv, JSON out, a timeout per call, no shell) and a fake `herdr` in `factory/e2e/harness/` lets the e2e suite run without it. The report goes through a file because a pane has no exit code and terminal text wraps. `terminal.ts` is replaced by routes that list herdr agents per request. The dashboard stays a plain page: it shows state and links out; it does not embed a terminal.

Slices to plan: (1) runner on herdr with the report file and the fake herdr, (2) dashboard status and Open in herdr, (3) Start session, (4) removal of the old terminal and `doctor`.

Rejected:
- **Keep our own terminal and also add herdr:** two ways to run an agent.
- **Embed herdr in the browser:** the community web UIs rely on herdr's private, changing APIs (`herdr-web` says so), so we link out instead.
- **Read the report from terminal text:** wrapped lines and redraws make it unreliable.

## Out of scope

- Remote machines, herdr plugins, other agents than Claude, and a herdr-based review loop.
- Changing GitHub-driven stages, labels or the PR flow.

## Open questions

1. **Tool limits.** An interactive Claude has no `--allowedTools` equivalent we have checked. Options: pass the same `--allowedTools` flags in `agent start … -- <args>` (recommended, to be verified), or use a settings file in the worktree.
2. **Budget.** `--max-budget-usd` is a `-p` flag. Recommend: keep it if the interactive CLI accepts it, otherwise drop `budgetUsd` for herdr runs and say so.
3. **Is herdr required?** Recommend yes: no fallback to `claude -p`, so there is one way to run.

## Release notes

The factory now runs its agents in herdr. You can see every run's state in the dashboard and open any of them in herdr to watch or step in, and sessions survive a reload. Install herdr first.
