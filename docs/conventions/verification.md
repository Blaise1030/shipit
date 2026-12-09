# Verification

Required before a PR is marked ready, run locally (there is no CI yet):

| Check | Command |
|---|---|
| Skill-content tests | `node --test test/*.test.js` |

When `factory/` exists, its typecheck, unit and e2e commands are added here by the PR that creates them.

Evals (`claude plugin eval`) are not required: they are slow and spend tokens.

Known-flaky tests: none.
