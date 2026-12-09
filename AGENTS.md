# shipit

A Claude Code plugin: skills in `skills/`, the session-start hook in `hooks/`, behaviour evals in `evals/`, skill-content tests in `test/`. See [README.md](README.md) for the layout and how each skill is used.

## Build and run

- Tests: `node --test test/*.test.js` (`node --test test/` alone does not run them)
- Evals (slow, spend tokens, not a required check): see [evals/README.md](evals/README.md)

## Rules

Feature work, or anything bigger than one PR: use the `shipkit` skill before planning or writing code.
One ready issue or task: use `buildkit`. Rules: [docs/conventions/ai-sdlc.md](docs/conventions/ai-sdlc.md).

## How to work

- **Research first.** Find facts in the code, docs, history and tools yourself. Never ask a human what you can look up.
- **Ask only for decisions.** Number each question and give your recommended answer, so "yes" accepts it. Ask everything answerable now in one round.
- **Decide from evidence.** Claim only what you ran or read in this session. Rank options with a recommendation and a reason.
- **Get fresh eyes.** Before a human sees your work, a reviewer without your context reads it. Findings are claims to verify, not orders.
- **Make it easy to approve.** Lead with the decision and the behaviour change. Detail stays on disk; on revisions, show the delta.
