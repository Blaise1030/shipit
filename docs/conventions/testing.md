# Testing

| Area | Level | Where | Framework |
|---|---|---|---|
| Skills (`skills/`, `hooks/`) | content tests | `test/*.test.js` | `node:test` |
| Skills | behaviour evals | `evals/<case>/` | `claude plugin eval` |
| Factory (`factory/`) | unit | beside the code in `factory/` | Vitest |
| Factory | end-to-end | `factory/e2e/*.e2e.test.ts` | Vitest, driving the `shipit-factory` CLI |
| Factory UI | unit | beside the code in `factory/ui/src/` | Vitest + Testing Library |
| Factory UI | end-to-end | `factory/ui/e2e/*.spec.ts` | Playwright |

A slice's end-to-end test goes in `factory/e2e/` for factory work. For skill work, the proving test is a content test in `test/` and, where behaviour changes, an eval case.

Factory end-to-end tests (decision 1 in `docs/specs/2026-12-10-factory-loop.md`): Vitest runs the real `shipit-factory` CLI against a fake `gh` and a fake `claude` on `PATH` and a real local git repo with a bare `origin`, built by `factory/e2e/harness/`. Playwright is kept for the factory UI (part 3), not used for the CLI. UI end-to-end tests drive `shipit-factory start` from that same harness and the built UI. Every test's `shipit.yml` sets `ui.port: 0` (the harness's `writeConfig` does), and reads the port from the `UI:` line `start` prints, so parallel tests and a running factory never share a port.

The Terminal tab (`docs/specs/2026-12-10-factory-terminal.md`) is tested at three levels. Its server unit tests (`factory/src/terminal.test.ts`) drive the real UI server with a real websocket client and a fake PTY in place of `node-pty`; its UI unit tests fake xterm.js and the websocket, because jsdom can run neither. Its end-to-end test (`factory/ui/e2e/terminal.spec.ts`) uses the real `node-pty`, a real xterm in Chromium and the harness's interactive fake `claude` (a `claude` run without `-p`), and waits on conditions, never fixed sleeps (a unit test that something did not happen waits a short fixed time). `node-pty` is optional: if it didn't install, that spec fails and the unit tests still pass. The worktree rules (build refusal, the hold, model choice) have `factory/e2e/terminal-worktree.e2e.test.ts` and `factory/ui/e2e/terminal-model.spec.ts`; the 30-minute idle kill is tested only at unit level, with a clock the test winds by hand, because the real CLI can't take a clock and the wait is not acceptable.
