# Factory request form models and terminal

- Status: approved (2026-12-10)
- Tracker: none yet (filed with the plan)
- Areas: `factory/src/` (`server.ts`, `api.ts`, `models.ts`, NEW `terminal.ts`), `factory/ui/` (New request tab, NEW Terminal tab), `factory/package.json`, `factory/AGENTS.md`, `docs/conventions/testing.md`, `SECURITY.md` if present
- Part 4. Builds on [factory-ui](2026-12-10-factory-ui.md) (**P3**): it replaces P3-F4.1's model text field with a dropdown and adds the Terminal tab. P3's slice 6 (the request form) is not built yet, so this spec is its source for the model field. Ids **P1-F…**, **P2-F…**, **P3-F…** refer to [factory-loop](2026-12-10-factory-loop.md), [factory-intake](2026-12-10-factory-intake.md) and P3. This is the shipit factory's dashboard; tabsh's own factory mode is a separate product and not covered here.

## Problem

- The New request form (P3-F4) asks for a build model in a free text field. You have to remember `opus` or `sonnet`, or a full model ID, and the name is only checked after you submit.
- When a run is blocked, or you want to look at a worktree, you leave the dashboard, open a terminal, `cd` into the worktree and start `claude` by hand.

## Flows

```mermaid
flowchart LR
  F[New request form] -->|model dropdown| R[request issue]
  T[Terminal tab] -->|pick folder + model| P[server starts claude in a PTY]
  P -->|websocket| X[terminal in the page]
```

### F1: Pick the build model from a list
`owner opens the New request form → picks a Claude model from a dropdown → the request carries it`

- F1.1: Given the form, when it opens, then **Build model** is a dropdown: `Repo default` (no model), then `haiku`, `sonnet`, `opus`, `fable`. These are the only names buildkit accepts (`skills/buildkit/SKILL.md`, "the one list"; any other name stops a run before work starts), so the form offers no others and no free text. The list comes from `models.ts`, the same constant the request check uses, so the two can't drift.
- F1.2: Given a chosen model, when the owner submits, then the request is sent exactly as P3-F4.2 says, and the dropdown's value is what P2's `Models:` line carries. `Repo default` sends no `Models:` line.
- F1.3: Given a model that isn't in that list and reaches `POST /api/requests` anyway, then the API answers `400` naming the field and creates no issue (P3-F4.3, unchanged).

### F2: Open a terminal in a worktree
`owner opens the Terminal tab, picks a folder and a model → a real terminal in the page runs claude there`

- F2.1a: Given the Terminal tab, when it opens, then **Folder** lists the watched repos' paths, **Model** is `Default` (no flag), and the tab shows the command that will run, for example `claude`, and a **Start** button.
- F2.1b: Given the Terminal tab, when it opens, then **Folder** also lists the factory's worktrees, which are the folders `<worktreeRoot>/<owner>-<repo>/issue-<n>` of a watched repo (the path pattern `worktree.ts` makes; the issue number comes from that path), and **Model** also offers `opus`, `sonnet`, `haiku` and `Other…`, a text field for a full model ID such as `claude-opus-5-5`. The list differs from F1's because it feeds `claude --model`, which takes aliases and full IDs, not buildkit's list. An `Other…` value must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` (letters or digits first, so it can never read as a flag); the server checks it and answers `400` otherwise. The command shown updates, for example `claude --model opus`.
- F2.2: Given a folder and model, when the owner clicks **Start**, then the server starts `claude` with argv `["--model", <model>]` (no `--model` for the default), with that folder as its working directory, in a pseudo-terminal (PTY). The process starts when the websocket opens and has authenticated (F3.2), not at `POST`. It does not start a shell and does not build a command string. The page shows the PTY's output and sends the owner's keystrokes and resizes to it.
- F2.3: Given the folder is a worktree whose issue has a run in the queue's active set (`queue.ts`), when **Start** is clicked, then the API refuses with `422` and the reason `a build is running in this worktree`, and nothing starts.
- F2.4: Given a session, when its `claude` exits, then the page shows `Session ended (exit <code>)` and the PTY is closed. When the owner closes the tab or the page, or the websocket drops, then the server kills `claude` within 5 seconds.
- F2.5: Given the session, then its environment is built from an allowlist, not the factory's whole environment: `PATH`, `HOME`, `USER`, `SHELL`, `TERM` (set to `xterm-256color`), `LANG`, `LC_*`, `TMPDIR`, `XDG_*`, `GH_TOKEN`, `GITHUB_TOKEN`, and every variable starting `ANTHROPIC_` or `CLAUDE_`. Anything else (cloud keys, `TABSH_*`) is left out. The start token is not in the environment, because the factory holds it in memory only. Factory runs (`runner.ts`) still inherit the whole environment; this spec doesn't change them.
- F2.6a: Given 3 sessions at once (counted from `POST` to exit), when a fourth `Start` is clicked, then it answers `429` and starts nothing.
- F2.6b: Given a session idle (no input and no output) for 30 minutes, then the server kills it and the page says so.
- F2.8: Given a folder with a session open, then the poll doesn't claim or resume that worktree's issue, and `cleanup.ts` keeps the worktree, until the session ends. A session on a watched repo's own path blocks neither.
- F2.7: Given `node-pty` can't load on this machine (it is a native add-on), then the Terminal tab says `Terminal unavailable: <reason>`, `Start` is disabled, and every other tab works. `npm install` still succeeds.

### F3: Only the owner can reach a terminal
`anyone or any page other than the owner's → can't start, see or type into a session`

- F3.1: Given the websocket upgrade, when its `Host` isn't `127.0.0.1:<port>` or `localhost:<port>`, or its `Origin` isn't the page's own origin, then the server refuses it with `403` (P3-F1.4 applies to upgrades, not only to HTTP).
- F3.2: Given the websocket, when it opens, then its first message (at most 4 KB, within 5 seconds) must carry the start token, or the server closes it with code 4401 and starts nothing. The token never goes in the URL, so it doesn't reach logs. Only after that does the PTY start.
- F3.5: Given `POST /api/terminal`, then it answers a random 128-bit session id and reserves a slot for 30 seconds; with no websocket by then, the slot is freed. A session accepts one websocket; a second is refused with 4409.
- F3.3: Given `POST /api/terminal` (create a session, answers its id) and the websocket, then each needs the token as every other `/api/` route does (P3-F1.3), and `Folder` and `Model` are checked against F2.1's lists and F1.2's pattern on the server. A folder not in the list answers `400`, so the browser can't pick any path.
- F3.4: Given the server restarts, then every session ends, and the page says the factory restarted (P3-F1.7).

## Approach

**Server.** A new `terminal.ts` owns the sessions. It uses `node-pty` (an `optionalDependencies` entry, so a failed native build doesn't fail `npm install`; F2.7) and `ws` for the websocket on the same HTTP server as the API. `POST /api/terminal` makes the session and answers `{ id }`; the websocket `/api/terminal/<id>` carries bytes both ways, with resize as a JSON control message. `claude` is found on `PATH` like the factory's runs find it.

**UI.** A Terminal tab with the folder and model pickers and an `xterm.js` view (`@xterm/xterm` with its fit addon), loaded only when the tab opens, so the first page load stays small. `bundleSize.ts` counts every `.js` file in `dist`, lazy chunks too, so the budget still applies: I bundled `@xterm/xterm` with its fit addon and measured 86.7 KB gzipped, which with today's 110.1 KB is about 197 KB, under the 300 KB limit. The slice's test is `npm run build:ui` staying within it.

**Not an attach to a build.** Factory runs are headless (`claude -p`), so there is no terminal to attach to. The Terminal tab opens a separate, interactive `claude` in the same folder. That's why F2.3 refuses a worktree with an active run: two agents editing one worktree would collide.

**Why a websocket** when P3 rejected one for the state refresh: that was one-way, 5-second data a poll covers; a terminal is two-way bytes.

**Security.** A session is a coding agent with write tools on the owner's machine, started by a request to a local server. The controls are F3 (token, `Host`/`Origin` checks, server-side allow-lists, no shell, no client-built command), F2.5 (a scrubbed environment) and F2.6a and F2.6b (the session cap and the idle kill). It is not sandboxed: the owner is at the keyboard, as in any terminal. Every slice passes the `security-review` skill.

**Slicing** (by flow, as `docs/conventions/ai-sdlc.md` asks; every slice has its end-to-end test and passes `/security-review`, since each touches `factory/`). 1: the terminal's walking skeleton: the Terminal tab opens a session in a watched repo's path with the default model, with all of F3, F2.1a, F2.2, F2.4, F2.5, F2.6a and F2.7 (server and tab together). 2: the New request form with the model dropdown (F1; P3's slice 6), independent of 1, so they can run in parallel. 3: the rest of the terminal: F2.1b (worktree folders, the model dropdown), the build-running refusal (F2.3), the session's hold on the worktree (F2.8) and the idle kill (F2.6b). Until 3 merges, `main` has a terminal with a cap but no idle kill; that gap is accepted, and slice 1's `/security-review` is told so.

**Tests.** Unit: the model list and name check, the folder allow-list, the refusal while building, the upgrade checks, with a fake PTY injected in place of `node-pty`. End to end (Playwright, as P3): a fake `claude` on `PATH` that echoes its input and exits on `exit`; the test starts a session, types, sees the echo, closes the page and sees the process gone. Waits are on conditions, never fixed sleeps. The harness's existing fake `gh` is reused.

Rejected:
- **Attach to the headless run:** no tty exists, and the stream is JSON, not a screen.
- **A shell in the page** (the owner types `claude` themselves): a general shell behind a token is a wider surface than one fixed program.
- **A free path or free command from the client:** F3.3's allow-lists exist so the browser can't choose what runs.
- **A "copy `cd <path> && claude --model <m>`" button instead of a terminal:** the simplest option and no new attack surface, rejected because the owner asked for a real terminal session in the dashboard. It stays the fallback if `node-pty` proves too fragile.
- **`tmux` or `ttyd` as the engine:** an extra program to install and a second port to guard.

## Out of scope

- Attaching to a running build, or showing a finished run's log (P3's out of scope stays).
- Any program other than `claude`, and a plain shell.
- Saving a session's history, or reopening a session after the page closes.
- More than one owner, or serving the dashboard beyond `127.0.0.1`.
- tabsh's factory mode.

## Open questions

The owner approved all four on 2026-12-10, each as recommended:
1. `node-pty` as an optional dependency, so a failed native build only disables the Terminal tab (recommended), or required.
2. Refuse a folder with an active build, and hold its worktree while a session is open (F2.3, F2.8; recommended), or allow it with a warning.
3. The request form offers only buildkit's four names (recommended: any other name makes buildkit stop). You earlier wanted this model agnostic: that needs buildkit to accept any model name, a change to `skills/buildkit/SKILL.md`, as its own item. The terminal already takes any full ID through `Other…`.
4. Build the embedded terminal at all, given it adds `node-pty`, `ws` and xterm, against a copy-command button (see Rejected). You asked for a real terminal, so this spec builds it.

## Release notes

The New request form now picks the build model from a dropdown. A new Terminal tab opens a real `claude` session in any watched repo or worktree, with the model you pick, right in the dashboard.
