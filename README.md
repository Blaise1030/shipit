# shipit

**Build it. Ship it. Show it.**

A Claude Code plugin that takes a feature from idea to release with agents doing the work and a human approving each step. The three user-facing skills are **ShipIt** (`/shipit`) for a whole feature, **BuildIt** (`/buildit`) for one PR, and **ShowIt** (`/showit`) for a demo. The old commands `/shipkit`, `/buildkit`, `/demokit` and `/demoit` stay as deprecated aliases:

```
SPEC🧑 → PLAN🧑 → [BUILD → REVIEW ↺]🧑merge × slices (parallel) → RELEASE🧑 → RETRO🧑
```

[![skills.sh](https://skills.sh/b/Blaise1030/shipit)](https://skills.sh/Blaise1030/shipit)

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

Or install just the skills (no plugin or hook) for any agent the [skills CLI](https://www.skills.sh/docs/cli) supports. Install the whole set, because `shipit` and `buildit` need the habit skills beside them:

```
npx skills add Blaise1030/shipit --all
```

Then run `/shipit init` once per repo. It audits the rules your repo already states, asks for the missing ones, and writes the SDLC conventions doc (by default `docs/conventions/ai-sdlc.md`, linked from `CLAUDE.md` or `AGENTS.md`). It also adds the routing line and the **How to work** principles block to that file.

**Work across several repos?** Run `/shipit init` in each repo, then `/shipit init workspace <org or repos>` in the repo that will hold specs and plans. It maps the repos (purpose, owners, who depends on whom), asks for the rules that cross repos, and writes a workspace doc. Each slice then gets one item per repo it touches, tagged with a repo label such as `repo:notes-api`, and builds in that repo under its own rules. A single repo never loads any of this.

**Deployment** is part of the plan: an ordered list of steps to production (migrations, deploys, flag flips, checks), tracked as one deployment item that a human works through at release. If merging deploys and nothing needs ordering, the plan says so in one line.

## Skills

You invoke three skills. Pick by the size of the work:

| Command | Invoke when | Usage |
|---|---|---|
| `/shipit` | A feature is too big for one PR, or you want the whole path from idea to release: spec, plan into tracked slices, build slices in parallel, release, retro | `/shipit init` once per repo · `/shipit <idea>` to start · `/shipit` to resume · `/shipit status` · `/shipit spec\|plan\|release\|retro` for one phase |
| `/buildit` | You have one issue, slice or well-defined task that fits in one PR, or a PR in progress to resume or re-review. Confirms the expected outcome, builds test-first, proves it with real check output, then loops on fresh-eyes, code and security review until clean. Sends work bigger than one PR to `/shipit` | `/buildit <issue or task>` · `/buildit` to resume |
| `/showit` | You need a demo video, walkthrough clip or GIF of a web app with a visible cursor, clicks, zooms and captions (Playwright) | `/showit <what to show>` |

Four skills hold the habits every phase uses without being told to: **`research`** for context before asking, **`ask`** only real decisions with a recommended answer, **`decide`** from evidence you ran or read, and **`convey`** in plain language with the right visual (diagram, chart, table, screenshot or video) so a tired human can approve without rubber-stamping. The fifth habit, review, is `elephant-goldfish-review`. `/shipit`, `/buildit` and `/showit` reference the ones they use. `/shipit init` writes their short form into `CLAUDE.md` or `AGENTS.md` as a **How to work** block, so they hold in every session in the repo, with or without a skill loaded.

`elephant-goldfish-review` runs for you: `/shipit` uses it on the spec and plan, and `/buildit` on the tests and PR. It hands the work to reviewers with no memory of the conversation, then verifies and resolves each finding, and handles any other review feedback (human, bot, CI) the same way. You can also ask for a "goldfish" or fresh-eyes review of any doc or diff.

A session-start hook tells the agent to route code work through the skills: `/shipit` for feature work, `/buildit` for one ready issue, and no feature code before an approved spec. It runs in every git repository and adds about 150 tokens to each session. In repos without an SDLC conventions doc it also says that shipit will answer first and offer to set one up. Outside git repositories it prints nothing.

## Requires

- Claude Code with subagents (for fresh reviewers and parallel slices) and git (worktrees for parallel slices).
- The tracker CLI your repo uses (for example `gh`).
- For `showit` only: Node 18+, Playwright with Chromium, and `ffmpeg`.

## Evals

`evals/` holds behaviour evals run with `claude plugin eval`, each one with and without the plugin. See [evals/README.md](evals/README.md).

## Licence

MIT (see `LICENSE`). Some passages in `research`, `ask`, `decide`, `convey` and `elephant-goldfish-review` are quoted from MIT-licensed packs (mattpocock/skills, obra/superpowers, github/spec-kit); each is marked at the passage, with the licences in [licenses/](licenses/). Also excepted: the reviewer personas in `skills/elephant-goldfish-review/personas/` are Google's Elephant-Goldfish Model personas, under the Apache License 2.0. See that folder's `NOTICE.md` and `LICENSE`.
