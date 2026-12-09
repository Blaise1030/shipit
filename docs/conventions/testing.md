# Testing

| Area | Level | Where | Framework |
|---|---|---|---|
| Skills (`skills/`, `hooks/`) | content tests | `test/*.test.js` | `node:test` |
| Skills | behaviour evals | `evals/<case>/` | `claude plugin eval` |
| Factory (`factory/`) | unit | beside the code in `factory/` | Vitest |
| Factory | end-to-end | `factory/e2e/*.e2e.test.ts` | Vitest, driving the `shipit-factory` CLI |

A slice's end-to-end test goes in `factory/e2e/` for factory work. For skill work, the proving test is a content test in `test/` and, where behaviour changes, an eval case.

Factory end-to-end tests (decision 1 in `docs/specs/2026-12-10-factory-loop.md`): Vitest runs the real `shipit-factory` CLI against a fake `gh` and a fake `claude` on `PATH` and a real local git repo with a bare `origin`, built by `factory/e2e/harness/`. Playwright is kept for the factory UI (part 3), not used for the CLI.
