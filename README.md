# shipit

A Claude Code plugin that takes a feature from idea to release with agents doing the work and a human approving each step:

```
SPEC🧑 → PLAN🧑 → [BUILD → REVIEW ↺]🧑merge × slices (parallel) → RELEASE🧑 → RETRO🧑
```

The skills hold the process. **Your repo holds the rules**: tracker, branch names, PR format, how a PR requests review, required checks, where tests live, owners, the release checklist. The skills read those rules from one SDLC conventions doc in your repo, so the same plugin works across repos without edits. When a rule is missing, the agent asks you and stops instead of guessing a common convention.

## Install

```
/plugin marketplace add Blaise1030/shipit
/plugin install shipit@shipit
```

To give a whole team the plugin, add it to the repo's `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "shipit": { "source": { "source": "github", "repo": "Blaise1030/shipit" } }
  },
  "enabledPlugins": { "shipit@shipit": true }
}
```

Then run `/shipkit init` once per repo. It audits the rules your repo already states, asks for the missing ones, and writes the SDLC conventions doc (by default `docs/conventions/ai-sdlc.md`, linked from `CLAUDE.md` or `AGENTS.md`).

## Skills

| Skill | Use it for |
|---|---|
| `shipkit` | A feature from idea to release: `/shipkit <idea>`, `/shipkit` to resume, `/shipkit status`, `/shipkit init`, or one phase (`spec`, `plan`, `release`, `retro`) |
| `buildkit` | One issue or task to a ready-for-review PR: confirms the expected outcome, builds test-first, proves it with real check output, then loops on fresh-eyes, code and security review until clean. Sends work bigger than one PR to `/shipkit` |
| `elephant-goldfish-review` | Fresh-eyes review of a spec, plan, tests or PR by reviewers with no memory of the conversation |
| `demokit` | Demo videos and GIFs of a web app with a visible cursor, clicks, zooms and captions (Playwright) |

## Requires

- Claude Code with subagents (for fresh reviewers and parallel slices) and git (worktrees for parallel slices).
- The tracker CLI your repo uses (for example `gh`).
- For `demokit` only: Node 18+, Playwright with Chromium, and `ffmpeg`.

## Evals

`evals/` holds behaviour evals run with `claude plugin eval`, each one with and without the plugin. See [evals/README.md](evals/README.md).

## Licence

MIT (see `LICENSE`), except the reviewer personas in `skills/elephant-goldfish-review/personas/` are Google's Elephant-Goldfish Model personas, under the Apache License 2.0. See that folder's `NOTICE.md` and `LICENSE`.
