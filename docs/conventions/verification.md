# Verification

Required before a PR is marked ready, run locally (there is no CI yet):

| Check | Command |
|---|---|
| Skill-content tests | `node --test test/*.test.js` |
| Factory typecheck, unit and end-to-end tests, UI build (with its bundle budget), UI unit and end-to-end tests | `cd factory && npm run typecheck && npm test && npm run e2e && npm run build:ui && npm --prefix ui test && npm --prefix ui run e2e` |

The factory checks need `npm install` in `factory/` once, and the UI end-to-end tests need Playwright's Chromium once: `cd factory && npx --prefix ui playwright install chromium`.

Evals (`claude plugin eval`) are not required: they are slow and spend tokens.

Known-flaky tests: none.
