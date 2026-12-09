# Testing

| Area | Level | Where | Framework |
|---|---|---|---|
| Skills (`skills/`, `hooks/`) | content tests | `test/*.test.js` | `node:test` |
| Skills | behaviour evals | `evals/<case>/` | `claude plugin eval` |
| Factory (`factory/`) | unit | beside the code in `factory/` | Vitest |
| Factory | end-to-end | `factory/e2e/` | Playwright |

A slice's end-to-end test goes in `factory/e2e/` for factory work. For skill work, the proving test is a content test in `test/` and, where behaviour changes, an eval case.
