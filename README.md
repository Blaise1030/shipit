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

Or install just the skills (no plugin, hook or factory) for any agent the [skills CLI](https://www.skills.sh/docs/cli) supports. Install the whole set, because `shipit` and `buildit` need the habit skills beside them:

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

## Factory

`shipit-factory` is a local loop that builds GitHub issues into PRs without anyone starting each run. Label an issue `factory:ready` in a watched repo; when a build slot is free the factory claims it (`factory:building`), makes a worktree for it, and runs `/buildit #<n>` there with `claude -p`. When the run ends `DONE: PR <url>`, the issue moves to `factory:in-review`. It runs on your machine and never merges. The factory itself pushes nothing; the `/buildit` run pushes its branch and opens the PR.

**Setup** (Node 24.3 or later, git 2.36 or later):

1. `cd factory && npm install && npm link` puts `shipit-factory` on `PATH`. `npm install` also builds the UI (`factory/ui/dist`). The plugin marketplace doesn't install it.
2. Sign `gh` in with the `repo` scope, and have `claude` on `PATH` and signed in.
3. Each watched repo needs a local clone and `/shipit init`.
4. Write `~/.shipit/shipit.yml`:

```yaml
pollIntervalSeconds: 60
concurrency: 3
runTimeoutMinutes: 90             # default; a run past this is stopped and blocked
budgetUsd: 10                     # optional; passed as --max-budget-usd
worktreeRoot: ~/.shipit/worktrees # default
logDir: ~/.shipit/logs            # default
labels:                           # optional; these are the defaults
  ready: factory:ready            # must match the Labels row in each repo's SDLC doc
  blocked: factory:blocked        # must match the Labels row in each repo's SDLC doc
  building: factory:building
  inReview: factory:in-review
  request: factory:request        # a request: see Requests below
  spec: factory:spec              # spec to changesRequested: a big request's stages and
  plan: factory:plan              #   gates, used by later intake releases; `labels`
  tracking: factory:tracking      #   creates them and repo health checks them already
  question: factory:question
  answered: factory:answered
  awaitingApproval: factory:awaiting-approval
  approved: factory:approved
  changesRequested: factory:changes-requested
allowedTools: [Read, Edit, Write, Glob, Grep, Agent, Skill, "Bash(git:*)", "Bash(gh:*)", "Bash(node:*)", "Bash(npm:*)", "Bash(npx:*)"]
repos:
  - github: owner/name
    path: ~/Developer/name        # local clone; worktrees are made from it
ui:
  port: 4870                      # default; 0 takes any free port. Restart to change
```

5. Run `shipit-factory labels` to create any of those labels a watched repo doesn't have yet. It prints each label it creates; a repo it can't change is reported and skipped, and the command then exits 1. Label names match GitHub's way, ignoring case.

**Changing `shipit.yml` while it runs.** Each poll first checks whether the file changed. If it did, the poll applies `concurrency`, `pollIntervalSeconds`, `runTimeoutMinutes`, `budgetUsd`, `models` and `repos` (what the UI's Settings tab edits) without a restart. Runs already going keep their settings: a lower `concurrency` stops new claims until fewer are running, and a new `pollIntervalSeconds` applies from the next wait. Any other field that changed prints `<field> changed: restart to apply` once and keeps its old value until a restart. A file that is no longer valid changes nothing; each error is printed once. Settings refuses to remove a repo, or change its `path`, while it has an issue running or in review.

**Run** `shipit-factory start` in a terminal. It refuses a `shipit.yml` with an unknown key, a wrong type or a missing field, and names each one by its path (for example `repos[1].path: required`). Otherwise it prints each watched repo with its state, the labels, the concurrency limit and the poll interval, then polls until you stop it. `--config <path>` reads another file; `--max-polls <n>` stops after n polls once their runs end. Each run's worktree is `<worktreeRoot>/<owner>-<name>/issue-<n>` and its full log is `<logDir>/<owner>-<name>/issue-<n>-<UTC time>.jsonl`.

A repo's state is checked against its default branch as fetched from `origin`, at start and on every poll. The factory claims or resumes issues only from a repo that is `watching`; runs already going in a repo that stops being `watching` carry on:

| State | Meaning | Fix |
|---|---|---|
| `watching` | Ready: its issues are claimed | |
| `needs /shipit init` | Neither `AGENTS.md` nor `CLAUDE.md` links an SDLC doc with a Labels row | Run `/shipit init` and merge it |
| `label mismatch: …` | The SDLC doc's ready or blocked label differs from `shipit.yml`; both names are shown | Make them agree |
| `missing labels: …` | GitHub lacks a configured label | `shipit-factory labels` |
| `can't check: …` | Fetching or reading the repo failed | See the message |

A change of state during a run is printed when the poll sees it.

`--allowedTools` limits what a run can call, but `Bash(node:*)` and `Bash(npx:*)` can run any code, and a worktree isn't a sandbox: a run can do anything your user account can. The run reads the issue's body and comments when it starts, so whoever can write those can steer code on your machine. Watch only repos where you trust everyone who can open, edit or comment on issues.

**Trust model: only collaborators start runs.** Anyone with triage access can label an issue, and an issue template can add labels on its own. So the factory checks a ready label (or a request label, see **Requests**) before it claims the issue: it reads the issue's events for whoever added `factory:ready` last, then that user's permission on the repo. Only `write`, `maintain` or `admin` counts. Otherwise the issue isn't claimed, keeps its label, and gets one comment (marked `<!-- shipit-factory:untrusted-label -->`) saying a collaborator with write access must add it; a collaborator adding it again gets it claimed. The check runs only for an issue about to take a free slot, and a user's permission is remembered for 10 minutes, so it costs one events read per claim plus one permission read per new user per 10 minutes. An ignored issue keeps its place at the front of the queue, so it is checked again on every poll with a free slot (an events read and a comments read) until someone removes its label or a collaborator adds it again. Labels added by bots and GitHub Actions count as untrusted. If GitHub can't answer the check for an issue, that issue isn't claimed this poll (a warning says why) and the others carry on. The same check runs on `factory:building` when a restart resumes leftover runs: an issue is resumed only if the factory's own `gh` user or a collaborator with write access added `factory:building` last; otherwise it isn't run and gets the same one comment.

A run that ends `BLOCKED:` loses `factory:building`; `/buildit` has already added `factory:blocked` and commented why. A run that fails, ends without a report (a budget stop too) or runs past `runTimeoutMinutes` (default 90; the factory stops it) is moved to `factory:blocked` with one comment giving the reason and the log path, plus the last 20 lines of the result for a run that ended on its own. Either way the factory moves on to the next issue.

**Retry or restart.** To retry a blocked issue, add `factory:ready` again. To pick up runs a stopped factory left behind, start it again: on its first poll it runs each issue still labelled `factory:building`. Either way the run reuses the issue's existing worktree, so its commits stay, and `/buildit` resumes from the branch or PR already there. Resumed runs take build slots like any other, ahead of ready issues, and each gets the full `runTimeoutMinutes`. If the worktree path holds anything other than a worktree of that repo's clone, the factory blocks the issue with a comment instead of running there. A restart assumes the old runs are gone: before starting again, check that the stopped factory left no `claude` process behind. `start` refuses to run beside another live factory (see **Status**).

**Requests.** `shipit-factory request --repo <owner/name> --title "<title>" "<text>"` opens an issue in a watched repo with `<text>` under `## Request` and the `factory:request` label, and prints its URL. `--build-model <model>` adds a `Models: build <model>` line; `--config <path>` reads another `shipit.yml`; put `--` before a text that starts with `-`. A repo that isn't in `shipit.yml`, or isn't `watching`, gets nothing created and the command exits 1 saying why. The factory claims a request like a ready issue, in the same oldest-first queue and after the same collaborator check, and runs `/buildit #<n>` on it. A request keeps `factory:request` while it builds; when the run ends `DONE: PR <url>`, it moves to `factory:in-review` and loses `factory:request`. A request run that ends any other way is blocked as described above, but keeps `factory:request`; to retry it, remove `factory:blocked`. Only a removal by a collaborator with write access counts; any other gets one comment and no run. An issue with more than one of `factory:ready`, `factory:request`, `factory:spec`, `factory:plan` and `factory:tracking` is never claimed and gets one comment (marked `<!-- shipit-factory:conflict -->`) naming them; remove all but one.

**Status.** `shipit-factory status` prints, for each watched repo, its state and its issues under five headings: Running (with elapsed time and log path), Queued (in the order they'll be claimed), Blocked, In review, and Stages. A request too big for one PR becomes a feature: its issue moves from `factory:request` to `factory:spec`, then `factory:plan`, then `factory:tracking` once its slices are sub-issues (see [the intake spec](docs/specs/2026-12-10-factory-intake.md) § The stages). Stages lists each issue with one of those four labels, oldest first, with its stage and what it waits for:

| Wait | Means, and what to do |
|---|---|
| `running` | the factory is running its stage now |
| `blocked` | its last run stopped. The stage label stays; a collaborator with write access removes `factory:blocked` to retry |
| `waits for a free slot` | it runs once one of the `concurrency` build slots frees up |
| `waits for questions #a, #b` | answer each question sub-issue in a comment, then a collaborator with write access adds `factory:answered`. A question closed without that label still holds the stage |
| `waits for your approval (spec\|plan)` | add `factory:approved`, or comment what to change and add `factory:changes-requested` |
| `waits for slices #a, #b (n of m closed)` | its open slices, and how many of its slices are closed. Question sub-issues don't count as slices |
| `conflicting labels …: remove all but one` | it has more than one of `factory:ready`, `factory:request`, `factory:spec`, `factory:plan`, `factory:tracking`, so it is never claimed |

For example:

```
  Stages:
    #3 Dark mode (spec): waits for questions #8
    #5 Search (tracking): waits for slices #12 (2 of 3 closed)
```

It reads `~/.shipit/status.json`, which the factory rewrites after every poll, so it is at most one poll old. If no factory is running it says so and exits 1.

```
shipit-factory running (pid 4242) since 2026-12-10T09:00:00.000Z; last poll 12s ago

acme/widget  watching
  Running:
    #12 Add CSV export (14m 3s), log /Users/you/.shipit/logs/acme-widget/issue-12-20261210T094512Z.jsonl
  Queued:
    #15 Fix login redirect
  Blocked:
    #9 Rate limits
  In review: none
```

Only one factory runs at a time: `start` refuses, exits 1 and claims nothing while `~/.shipit/status.json` names a live process. A factory that crashed leaves the file behind with a dead pid, and the next `start` takes it over. If that pid has since been reused by another process, `start` keeps refusing: delete the file once you're sure no factory is running.

**UI.** `start` also serves a local page and prints its link first, as `UI: http://127.0.0.1:4870/#token=<token>`. Open that exact link: the token is new on every start, and the page keeps it for that browser tab only. The Graph tab shows one row per request and feature, across your repos: request, its questions, spec and plan, each node with its state (`Your turn` where it waits for you) and linked to its issue on GitHub. It reads the factory's state every 5 seconds; that state is rebuilt once per poll, so the page costs GitHub nothing. The server listens on `127.0.0.1` only, answers the API only with the token, and refuses any request whose `Host` or `Origin` isn't this server, so another web page in your browser can't reach it. Opened without the token, the page says to open the printed link.

**Update** with `git pull`, then `npm install` in `factory/`.

## Requires

- Claude Code with subagents (for fresh reviewers and parallel slices) and git (worktrees for parallel slices).
- The tracker CLI your repo uses (for example `gh`).
- For `showit` only: Node 18+, Playwright with Chromium, and `ffmpeg`.

## Evals

`evals/` holds behaviour evals run with `claude plugin eval`, each one with and without the plugin. See [evals/README.md](evals/README.md).

## Licence

MIT (see `LICENSE`). Some passages in `research`, `ask`, `decide`, `convey` and `elephant-goldfish-review` are quoted from MIT-licensed packs (mattpocock/skills, obra/superpowers, github/spec-kit); each is marked at the passage, with the licences in [licenses/](licenses/). Also excepted: the reviewer personas in `skills/elephant-goldfish-review/personas/` are Google's Elephant-Goldfish Model personas, under the Apache License 2.0. See that folder's `NOTICE.md` and `LICENSE`.
