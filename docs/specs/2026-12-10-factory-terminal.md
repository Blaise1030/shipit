# Factory request form models and terminal

- Status: draft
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

- F1.1: Given the form, when it opens, then **Build model** is a dropdown. Its first option is `Repo default` (no model). Then come `haiku`, `sonnet`, `opus`, `fable`, then every other model name set in `shipit.yml`, then `Other…`.
- F1.2: Given `Other…`, when the owner picks it, then a text field appears for a model name or full ID. A name that fails `^[A-Za-z0-9._-]{1,64}$` (P1-F1.4) is shown as an error beside the field and can't be submitted.
- F1.3: Given a chosen model, when the owner submits, then the request is sent exactly as P3-F4.2 says, and the dropdown's value is what P2's `Models:` line carries. `Repo default` sends no `Models:` line.
- F1.4: Given a model that fails the name check and reaches `POST /api/requests` anyway, then the API answers `400` naming the field and creates no issue (P3-F4.3, unchanged).

### F2: Open a terminal in a worktree
`owner opens the Terminal tab, picks a folder and a model → a real terminal in the page runs claude there`

- F2.1: Given the Terminal tab, when it opens, then **Folder** lists only the watched repos' paths and the worktrees under `worktreeRoot` that belong to a watched repo, and **Model** is the same dropdown as F1.1 without `Repo default` (that option means `claude`'s own default). It shows the command that will run, for example `claude --model opus`, and a **Start** button.
- F2.2: Given a folder and model, when the owner clicks **Start**, then the server starts `claude` with argv `["--model", <model>]` (no `--model` for the default), with that folder as its working directory, in a pseudo-terminal (PTY). It does not start a shell and does not build a command string. The page shows the PTY's output and sends the owner's keystrokes and resizes to it.
- F2.3: Given the folder is a worktree whose issue is `building` (a run is active), when **Start** is clicked, then the API refuses with `422` and the reason `a build is running in this worktree`, and nothing starts.
- F2.4: Given a session, when its `claude` exits, then the page shows `Session ended (exit <code>)` and the PTY is closed. When the owner closes the tab or the page, or the websocket drops, then the server kills `claude` within 5 seconds.
- F2.5: Given the session, then its environment is the factory's minus the start token and every `TABSH_*` variable. `HOME`, `PATH` and the GitHub and Claude credentials stay, because `claude` needs them.
- F2.6: Given a session idle (no input and no output) for 30 minutes, then the server kills it and the page says so. At most 3 sessions run at once; a fourth `Start` answers `429`.
- F2.7: Given `node-pty` can't load on this machine (it is a native add-on), then the Terminal tab says `Terminal unavailable: <reason>`, `Start` is disabled, and every other tab works. `npm install` still succeeds.

### F3: Only the owner can reach a terminal
`anyone or any page other than the owner's → can't start, see or type into a session`

- F3.1: Given the websocket upgrade, when its `Host` isn't `127.0.0.1:<port>` or `localhost:<port>`, or its `Origin` isn't the page's own origin, then the server refuses it with `403` (P3-F1.4 applies to upgrades, not only to HTTP).
- F3.2: Given the websocket, when it opens, then its first message must carry the start token, or the server closes it with code 4401 and starts nothing. The token never goes in the URL, so it doesn't reach logs.
- F3.3: Given `POST /api/terminal` (create a session, answers its id) and the websocket, then each needs the token as every other `/api/` route does (P3-F1.3), and `Folder` and `Model` are checked against F2.1's lists and F1.2's pattern on the server. A folder not in the list answers `400`, so the browser can't pick any path.
- F3.4: Given the server restarts, then every session ends, and the page says the factory restarted (P3-F1.7).

## Approach

**Server.** A new `terminal.ts` owns the sessions. It uses `node-pty` (an `optionalDependencies` entry, so a failed native build doesn't fail `npm install`; F2.7) and `ws` for the websocket on the same HTTP server as the API. `POST /api/terminal` makes the session and answers `{ id }`; the websocket `/api/terminal/<id>` carries bytes both ways, with resize as a JSON control message. `claude` is found on `PATH` like the factory's runs find it.

**UI.** A Terminal tab with the folder and model pickers and an `xterm.js` view (`@xterm/xterm` with its fit addon), loaded only when the tab opens, so the first page load stays small and the total JavaScript stays within P3-F6.5's 300 KB.

**Not an attach to a build.** Factory runs are headless (`claude -p`), so there is no terminal to attach to. The Terminal tab opens a separate, interactive `claude` in the same folder. That's why F2.3 refuses a worktree with an active run: two agents editing one worktree would collide.

**Security.** A session is a coding agent with write tools on the owner's machine, started by a request to a local server. The controls are F3 (token, `Host`/`Origin` checks, server-side allow-lists, no shell, no client-built command), F2.5 (a scrubbed environment) and F2.6 (caps). It is not sandboxed: the owner is at the keyboard, as in any terminal. The slice that adds the server route passes the `security-review` skill.

**Slicing.** 1: F1 (the dropdown and the request form's model field, which is P3's slice 6). 2: F2 and F3 on the server, tested without a browser. 3: the Terminal tab. Each is its own PR.

**Tests.** Unit: the model list and name check, the folder allow-list, the refusal while building, the upgrade checks, with a fake PTY injected in place of `node-pty`. End to end (Playwright, as P3): a fake `claude` on `PATH` that echoes its input and exits on `exit`; the test starts a session, types, sees the echo, closes the page and sees the process gone. Waits are on conditions, never fixed sleeps. The harness's existing fake `gh` is reused.

Rejected:
- **Attach to the headless run:** no tty exists, and the stream is JSON, not a screen.
- **A shell in the page** (the owner types `claude` themselves): a general shell behind a token is a wider surface than one fixed program.
- **A free path or free command from the client:** F3.3's allow-lists exist so the browser can't choose what runs.
- **`tmux` or `ttyd` as the engine:** an extra program to install and a second port to guard.

## Out of scope

- Attaching to a running build, or showing a finished run's log (P3's out of scope stays).
- Any program other than `claude`, and a plain shell.
- Saving a session's history, or reopening a session after the page closes.
- More than one owner, or serving the dashboard beyond `127.0.0.1`.
- tabsh's factory mode.

## Open questions

Three decisions for the owner, with my recommendation each; confirm at this gate:
1. `node-pty` as an optional dependency, so a failed native build only disables the Terminal tab (recommended), or as a required one.
2. Refuse a folder with an active build (F2.3, recommended), or allow it with a warning.
3. The model list is the four known aliases plus models already in `shipit.yml` plus `Other…` (recommended), or a list that is only configured in `shipit.yml`.

## Release notes

The New request form now picks the build model from a dropdown. A new Terminal tab opens a real `claude` session in any watched repo or worktree, with the model you pick, right in the dashboard.
