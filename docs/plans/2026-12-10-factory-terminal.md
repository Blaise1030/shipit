# Factory model dropdown and Terminal tab: slice plan

- Status: approved (2026-12-10)
- Spec: [docs/specs/2026-12-10-factory-terminal.md](../specs/2026-12-10-factory-terminal.md)
- Parent: #99

```mermaid
flowchart LR
  S1[1 · Open a session in a watched repo (walking skeleton)]
  S2[2 · New request form with the model dropdown]
  S3[3 · Worktree folders, model choice, build refusal, idle kill]
  S1 --> S3
```

Waves: **1, 2** (independent, can run in parallel) → **3**. Slice 1 is the walking skeleton: the whole path from the Terminal tab to a running `claude` in a PTY, with the security it can't ship without. Slice 2 is P3's unbuilt slice 6 and follows P3's request-form criteria (F4) with the dropdown from the spec's F1. Slice 3 adds to slice 1's tab and server. Not a slice: #103 (buildkit accepts any model name) needs its own spec first.

Accepted gap: until slice 3 merges, `main` has a terminal with a cap of 3 sessions but no idle kill (F2.6b). Slice 1's `/security-review` is told this.

Terms: P1, P2, P3 and "session" are as in the spec.

## Slice 1: Open a session in a watched repo (walking skeleton)

- Tracker: #101
- Depends on: none
- Flow: Owner opens the Terminal tab → picks a watched repo and clicks Start → a real terminal in the page runs `claude` there → the owner types and sees output → closes it and the process ends
- Acceptance criteria:
  - F2.1a: the tab lists the watched repos' paths, Model is `Default`, it shows the command, and has Start.
  - F2.2: Start runs `claude` (no `--model`) in that folder in a PTY, argv fixed, no shell, started when the websocket has authenticated; keystrokes and resizes reach it.
  - F2.4: `claude` exiting shows `Session ended (exit <code>)`; closing the page or dropping the socket kills it within 5 seconds.
  - F2.5: the session's environment is the allowlist in the spec; `TABSH_*` and other variables are absent.
  - F2.6a: a fourth session at once gets `429`.
  - F2.7: if `node-pty` can't load, the tab says `Terminal unavailable: <reason>`, Start is disabled, other tabs work, `npm install` succeeds.
  - F3.1: an upgrade with a bad `Host` or `Origin` gets `403`.
  - F3.2: the first websocket message (4 KB, 5 seconds) must carry the token, or close 4401 with no PTY started.
  - F3.3: `POST /api/terminal` and the websocket need the token; a folder outside the list gets `400`.
  - F3.4: a factory restart ends every session and the page says so.
  - F3.5: `POST` answers a random 128-bit id and holds a slot 30 seconds; a second websocket gets 4409.
- End-to-end test: factory/ui/e2e/terminal.spec.ts: a fake `claude` on `PATH` that echoes input and exits on `exit` → open the tab → Start on the watched repo → type `hi` and see it echoed → check the process env has no `TABSH_*` → close the page → the process is gone within 5 seconds; three sessions kept open, a fourth Start gets 429; a websocket with `Origin: http://evil.test` is refused; one that sends no token is closed 4401 and starts nothing.
- Unit tests: F2.1a, F2.2, F2.4, F2.5, F2.6a, F2.7, F3.1, F3.2, F3.3, F3.4, F3.5, one each, with a fake PTY in place of `node-pty`
- Touches: factory/src/{terminal,server,api}.ts, factory/package.json (`node-pty` in `optionalDependencies`, `ws`), factory/ui/ (Terminal tab, `@xterm/xterm` and its fit addon, lazy loaded; shadcn components via the CLI as shipped), factory/e2e/harness/ (fake `claude` that echoes), factory/AGENTS.md, docs/conventions/testing.md
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: worktree folders, the other models, refusal while building, the worktree hold (3); the idle kill (3, accepted gap above)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green (`npm run build:ui` stays within 300 KB gzipped), `/security-review` has run, and the PR links this item

## Slice 2: New request form with the model dropdown

- Tracker: #100
- Depends on: none
- Flow: Owner opens New request → picks repo, title, text and a build model from a dropdown → submits → sees the new issue's link and a new row in the graph
- Acceptance criteria:
  - F1.1: the Build model dropdown is `Repo default`, `haiku`, `sonnet`, `opus`, `fable`, from `models.ts`'s one list; no free text.
  - F1.2: a submit sends P3-F4.2's request; the value is P2's `Models:` line; `Repo default` sends none.
  - F1.3 with P3-F4.3: a model outside the list, or an empty title or text, sent to `POST /api/requests` gets `400` naming the field and creates no issue.
  - P3-F4.1 (Repo list), P3-F4.2 and P3-F4.4 as P3 words them, with the model field as above.
- End-to-end test: factory/ui/e2e/request.spec.ts: pick repo, title, text and `opus` → submit → the page shows the new issue's number and link, the fake `gh` got a `Models: build opus` line, and a row appears; `Repo default` sends no `Models:` line; a `curl` of an unlisted model, and one with an empty title, each get 400.
- Unit tests: F1.1, F1.2, F1.3, P3-F4.1, P3-F4.2, P3-F4.3, P3-F4.4, one each
- Touches: factory/src/{api,models}.ts, factory/ui/src/ (New request tab; shadcn select and textarea via the CLI as shipped, no overrides), factory/e2e/
- Owner: Blaise1030 · Shared seams: none
- Not in this slice: the Terminal tab (1, 3); other model names (#103)
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Slice 3: Worktree folders, model choice, build refusal, idle kill

- Tracker: #102
- Depends on: 1
- Flow: Owner picks a factory worktree and a model → Start → a terminal opens there; for a worktree with a running build, Start is refused
- Acceptance criteria:
  - F2.1b: Folder also lists the factory's worktrees; Model also offers `opus`, `sonnet`, `haiku` and `Other…` (a full ID matching `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, checked on the server); the shown command updates.
  - F2.3: a worktree whose issue is in the queue's active set is refused with `422` and `a build is running in this worktree`.
  - F2.6b: a session idle 30 minutes is killed and the page says so.
  - F2.8: while a session is open in a worktree, the poll doesn't claim or resume its issue and `cleanup.ts` keeps it.
- End-to-end test: factory/e2e/terminal-worktree.e2e.test.ts and factory/ui/e2e/terminal-model.spec.ts: a worktree folder and `Other…` with `claude-opus-5-5` → the fake `claude` got `--model claude-opus-5-5`; `--evil` is refused 400; with the issue running, Start gets 422; with a session open, a `ready` issue for that worktree isn't claimed and its merged-PR cleanup keeps the folder. The idle kill (F2.6b) is proved at unit level with an injected clock, because the real CLI can't take a clock and a 30-minute wait is not acceptable; the end-to-end test doesn't cover it.
- Unit tests: F2.1b, F2.3, F2.6b, F2.8, one each
- Touches: factory/src/{terminal,poll,cleanup,queue}.ts, factory/ui/src/ (Terminal tab pickers; shadcn select via the CLI if slice 2 hasn't added it)
- Owner: Blaise1030 · Shared seams: `poll.ts` and `cleanup.ts` (read only what F2.8 needs)
- Not in this slice: nothing else
- Done when: every criterion above has a passing test, the end-to-end test passes, the required checks are green, `/security-review` has run, and the PR links this item

## Definition of done
Every criterion has a passing test, the end-to-end test passes, the required checks are green (`docs/conventions/verification.md`), `/security-review` has run, and the PR says `Closes #<this issue>`.

## Coverage

| Criterion | Slice |
|---|---|
| F2.1a, F2.2, F2.4, F2.5, F2.6a, F2.7, F3.1–F3.5 | 1 |
| F1.1, F1.2, F1.3 (with P3-F4.1–F4.4) | 2 |
| F2.1b, F2.3, F2.6b, F2.8 | 3 |

## Deployment

- Tracker: #104 · Blaise1030 · Blocked by: #100 #101 #102 · Deployed by: the owner, ticking each step

1. [ ] With no run active (`shipit-factory status`), `git pull`, then `npm install` in `factory/` (it builds the UI and tries to build `node-pty`; if that fails the Terminal tab says so). ⚠️ confirm Blaise1030
2. [ ] Restart the factory and open the printed `UI:` link.
3. [ ] Release: a `chore:` commit bumps `.claude-plugin/plugin.json` (minor), per `ai-sdlc.md` § Release.
4. [ ] Check after deploy: send a request with a model from the dropdown; open Terminal, start `claude` in a repo and type; close the page and confirm no `claude` process is left. ⚠️ confirm Blaise1030
