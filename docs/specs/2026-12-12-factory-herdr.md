# Factory: run builds in herdr

- Status: approved (2026-12-12) by the owner's merge of #139; amended after the plan review (F1.1 to F1.3, F1.5, F1.6, F2.1, F2.3, F3.2, F4.1, security): awaiting re-approval
- Tracker: none yet (filed with the plan)
- Areas: `factory/src/runner.ts` (the only module that spawns `claude`), `stages.ts` and the prompt lines in `runner.ts` (where the report is written), `blocked.ts` and `status.ts` (they show a run's `logFile`), `poll.ts` (startup resume, concurrency), `cleanup.ts`, `config.ts`, `terminal.ts` and `Terminal.tsx` (removed), the request page of [factory-requests-sidebar](2026-12-12-factory-requests-sidebar.md), `factory/e2e/harness/` (a fake `herdr`), `factory/AGENTS.md`
- Part 8. Replaces slice 4 of the requests-sidebar plan, and removes the Terminal of [factory-terminal](2026-12-10-factory-terminal.md) (its F2.8 `held` hook stays only if a later spec needs it).

Terms: [herdr](https://herdr.dev) is a terminal server for coding agents. Its CLI drives a background server: a **workspace** holds **tabs**, a tab holds **panes**, a pane can run an **agent** whose state is `idle`, `working` or `blocked`. A **run** is one `claude` invocation for one stage of one issue ([factory-loop](2026-12-10-factory-loop.md); a stage's **report line** is what `stages.ts` defines: `DONE`, `BLOCKED`, `QUESTIONS`, `AWAITING_APPROVAL`, `TRACKED`).

## Problem

The factory runs `claude -p` as a hidden child. You can't watch or step into a run, and the factory carries its own terminal (PTY, websocket, xterm) that herdr already is. The owner has chosen herdr as the place agents run.

## What I checked (2026-12-12, herdr 0.9.5, `claude` 2.1.345, throwaway sessions)

- `herdr server` runs with no window. `agent start --kind claude`, `agent prompt … --wait`, `agent get` (state) and `agent read --source recent` (text) all work.
- A new folder stops Claude at its trust prompt, and herdr shows `blocked`. A folder already recorded as trusted in `~/.claude.json` (`projects["<abs path>"].hasTrustDialogAccepted = true`) starts with no prompt. `claude -p` skips this prompt today.
- `--allowedTools` is accepted by an interactive `claude` (`agent start … -- --allowedTools Read`). `--max-budget-usd` works only with `-p`, so `budgetUsd` cannot apply to a herdr run.
- A tool outside the allowlist does not fail: Claude shows a dialog and waits, and herdr still reported `idle` while it waited. So `idle` is not proof of "finished", and a run's end is decided by its report (F1.2), with the timeout as the backstop.
- A pane has no exit code.

## Flows

```mermaid
flowchart LR
  C[poll claims an issue] --> W[worktree, trusted] --> A[herdr tab + agent] --> R[report file] --> G[GitHub: PR, labels]
  A -. state .-> U[dashboard row]
```

### F1: A build runs in herdr
`the poll claims a ready issue → an agent runs in a herdr tab in its worktree → the run ends with a report → the PR flow is unchanged`

- F1.1: Given a claimed issue, then the runner, in order: (1) records the worktree as trusted for Claude (F2.1); (2) deletes any old report file for the issue; (3) creates the repo's herdr workspace if it is missing and a tab for the issue with `--cwd` the worktree; (4) runs `agent start` for `claude` with the configured `allowedTools` plus a write permission for that run's report file only; (5) writes the stage prompt to `<logDir>/<repo>/issue-<n>.<stage>.prompt.md` and sends one short line telling the agent to read that file and follow it (no issue text goes through `argv` or the terminal's input). The tab's title is `shipit <repo>#<issue>`. The runner never spawns `claude` itself.
- F1.2: Given a run, then it ends at the first of: the report file holds a valid report line, or `runTimeoutMinutes` passes (`timedOut`). There is no rule that ends a run because the agent is `idle`: herdr can show `idle` while a dialog waits, so the timeout is the backstop, and an idle agent with no report shows as `idle` on the dashboard for the owner to see. The report file is `<logDir>/<repo>/issue-<n>.<stage>.report` (outside the worktree, so it never makes the worktree "unsaved work", and the stage in the name keeps a late write from an old agent out of a new run). It is checked every 2 seconds, and counts only when its last non-empty line is complete (ends with a newline) and is one report line as `stages.ts` reads it today. The agent writes it as its last act. It is never read from terminal text.
- F1.3: Given a run that ended, then its tab is closed (a failed close is logged and does not change the result), and the run's transcript (`agent read --source recent`, best effort) is saved as the run's `logFile` in `logDir`. `RunResult.failed` carries `exitCode: null`. The "Log:" lines of blocked comments and `shipit-factory status` name that file as before (while a run is going it does not exist yet, and `status` says so). The transcript is the pane's recent output, so a long run's log can be cut at herdr's limit; the file says when it was. `budgetUsd` is deprecated in `config.ts` with a warning.
- F1.4: Given `herdr` missing, older than the minimum version (0.9.5), its server stopped, or `agent start` failing, then the run is `failed` with herdr's message and the poll carries on. At start, `shipit-factory start` says so with the install command and starts no runs.
- F1.5: Given a run whose agent is `blocked` (a trust, permission or tool dialog), then the issue shows `needs you` with the reason `agent needs input in herdr` and the command to open it; the timeout keeps running; answering in herdr lets the run continue. The reason shows in `shipit-factory status` and as the `blocked` node's wait text in `/api/state` (the dashboard already renders it), and the prompt line "A tool you need being refused is a blocker" is reworded to say the agent will ask in the pane and should wait there. A blocked run holds its concurrency slot until the timeout, when it is `timedOut`, its tab closed and the owner's pending answer lost. `concurrency` and the per-repo limit are otherwise unchanged.
- F1.6: Given the factory restarts while a run is in flight, then at startup it closes every herdr tab whose title starts with `shipit ` (its own; the owner's tabs have other titles) and runs each `building` issue again from its stage's resume rules (factory-loop F3.4), so there is never a second factory agent in a worktree. `cleanup.ts` also closes an issue's tab before it removes the worktree. While a run is active, the Terminal refuses a session in that worktree (it uses the runner's list of active runs, since a run is no longer a child process).
- F1.7: Given `budgetUsd` is set, then herdr runs ignore it, and start prints one line saying so.

### F2: Trust and tools
- F2.1: Given a worktree the factory created (its real path is under `worktreeRoot`, after resolving symlinks and `..`), then before the run its path is added to `~/.claude.json` as trusted: read the file, add the one key, write a temp file with the same mode and rename it over the original, then read it back and check the key; and check again right before `agent start`. A missing file is created with only that key. A file that does not parse fails the run (`failed`, "cannot read ~/.claude.json") and is never rewritten. Every other key is kept.
- F2.3: Given trust lets Claude run a project's hooks and MCP servers, then the worktree is trusted only if `.claude/settings.json`, `.claude/settings.local.json`, `.claude/hooks` and `.mcp.json` are the same as on the repo's default branch (`git diff --quiet origin/<default> --`); if not, the run is `blocked` with `worktree changes Claude project settings: review it before it runs` and nothing is trusted.
- F2.2: Given `allowedTools`, then it is passed to the agent as in `claudeArgs` today. A tool outside it makes the agent wait for an answer rather than refuse (see What I checked); the run then ends by F1.5 or the timeout, with the owner able to answer in herdr.

### F3: The dashboard shows each run
- F3.1: Given a request with a run, then its row in the sidebar shows the agent's state (`working`, `blocked`, `idle`) beside the loop's mark (the mark of the requests-sidebar spec), and `blocked` adds the `needs you` badge.
- F3.2: Given the request's page, then its Agent area shows the state and the command to open that tab in herdr (with a copy button). It starts nothing: sessions the owner wants are started in herdr itself.
- F3.3: Given a page reload or a factory restart, then the states are read from herdr again and no session is lost.

### F4: Remove the old terminal
- F4.1: Given the change is complete, then `node-pty`, `ws`, `xterm`, the terminal routes and websocket, the Terminal page and item, `folderRepos` and `folderIssues` (if added), and the `connect-src` and `style-src 'unsafe-inline'` additions to the page security policy (factory-terminal) are gone, and `npm run build:ui` still prints the bundle under 300 KB.

## Approach

`runner.ts` keeps `startRun(req, cfg) → { result, logFile, stop }` and `RunResult`, with `exitCode` always `null` for herdr runs; `stop()` closes the tab. A small `herdr.ts` wraps the CLI (fixed argv, JSON output, a timeout per call, no shell). A fake `herdr` in `factory/e2e/harness/` runs the e2e suite with no herdr installed. The prompt lines ask for the report file instead of a final reply line (`stages.ts` and `runner.ts`); the `buildit` skill's own "Report line" stays as the content.

Security: trusting a folder lets Claude run what the repo says to (hooks, MCP servers), so F2.3 refuses it when a branch changes those files; a PR author could otherwise run commands on the owner's machine. The herdr socket is local and unauthenticated, and issue text (untrusted) becomes an agent's prompt, as today with `claude -p`. A local process that can reach the socket can already drive any agent. The factory still checks who labelled an issue (`trust.ts`) before any run, and the PR must pass `/security-review`.

Slices to plan: (1) a ready issue is built in herdr and ends in a PR, end to end, with the fake herdr, trust, report file and restart rule; (2) the dashboard shows each run's state and the open command, and the old terminal stack is removed.

Rejected:
- **Keep `claude -p` as a fallback:** two ways to run; herdr is required.
- **Read the report from terminal text:** wrapped lines and redraws make it unreliable.
- **Embed herdr in the browser:** community web UIs use herdr's private, changing APIs.
- **A Start session button:** the owner starts agents in herdr; revisit if needed.

## Out of scope

- Remote machines, herdr plugins, agents other than Claude, a `shipit-factory doctor` command.
- Changing stages, labels or the PR flow.

## Open questions

None: herdr is required, the budget is dropped, and the timeout counts blocked time (all decided above).

## Release notes

The factory now runs its builds in herdr. Open any run in herdr to watch it or step in; the dashboard shows each run's state. The Terminal page is gone, and `budgetUsd` no longer applies to builds. Install herdr first (`brew install herdr`).
