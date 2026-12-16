# Verification

Required before a PR is marked ready, run locally (there is no CI yet):

| Check | Command |
|---|---|
| Skill-content tests | `node --test test/*.test.js` |

Evals (`claude plugin eval`) are not required: they are slow and spend tokens.

Known-flaky tests: none.
