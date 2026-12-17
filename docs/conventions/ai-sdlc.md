<!-- /shipit SDLC conventions. Written by /shipit init; edit freely. -->
# SDLC

How a feature goes from idea to release when agents do the work, with the `/shipit` and `/buildit` skills. The skills hold the process; this doc holds **this project's rules**, which they look up here. 🧑 marks a gate, where the agent stops for a human.

## Project rules

| Rule | Here |
|---|---|
| Tracker | GitHub Issues on `Blaise1030/shipit`, through the `gh` CLI |
| Labels | ready: `factory:ready` · blocked: `factory:blocked` · building: `factory:building` · in review: `factory:in-review` · request: `factory:request` · spec: `factory:spec` · plan: `factory:plan` · tracking: `factory:tracking` · question: `factory:question` · answered: `factory:answered` · awaiting approval: `factory:awaiting-approval` · approved: `factory:approved` · changes requested: `factory:changes-requested` · lanes: none |
| Specs | `docs/specs/<yyyy-mm-dd>-<slug>.md` |
| Plans | `docs/plans/<yyyy-mm-dd>-<slug>.md` |
| Demos | `docs/demos/<slug>/` |
| Retros and trial log | `docs/retros/<yyyy-mm-dd>-<slug>.md`, [docs/retros/trial-log.md](../retros/trial-log.md) |
| Builder | shipit factory |
| Integration: branch names, base, building on unmerged work, PR target | [branching.md](branching.md) |
| Commit and PR format, tracker linking, how a PR requests review | [git.md](git.md) |
| Required checks and known-flaky tests | [verification.md](verification.md) |
| Tests and end-to-end location | [testing.md](testing.md) |
| Area conventions | [README.md](../../README.md) for the plugin layout; [factory/AGENTS.md](../../factory/AGENTS.md) for the factory |
| Owners and shared seams | One owner (Blaise1030) for every path. No shared seams |
| Code review | `elephant-goldfish-review` skill, then `/code-review` |
| Security | `/security-review` on every PR that touches `factory/` |
| Release checklist | Release section below |
| Deployment: how changes reach production, and in what order | Merging to `main` deploys: the plugin marketplace installs from GitHub |

A rule marked `not set` was skipped at init. A phase that needs it asks the human.

## Release

1. Required checks pass on `main` ([verification.md](verification.md)).
2. A `chore:` commit bumps `version` in `.claude-plugin/plugin.json` (semver: feat → minor, fix → patch).
3. The owner merges. Merging is the release.

## How work is sliced

These hold for any work bigger than one PR, whether or not the `shipit` skill is loaded.

- No code before the spec is approved 🧑.
- Slice by user-visible flow, never by layer. No "foundation", "types", "contract", "integration" or "e2e-only" slices.
- Slice 1 is the walking skeleton: the thinnest end-to-end version of the main flow, with stubs for the shared seams later slices would all edit.
- Each slice ships with the test that proves its flow end to end.
- Dependencies are slice ids, listed only when a flow really needs the other slice. Independent slices run in parallel.
