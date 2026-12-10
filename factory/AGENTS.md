# shipit factory

`shipit-factory` is a local Node (TypeScript) loop that builds GitHub issues labelled ready into PRs with `/buildkit`. Spec: `docs/specs/2026-12-10-factory-loop.md`. Plan: `docs/plans/2026-12-10-factory-loop.md`.

## Build and run

- Node 24.3 or later. Node runs the `.ts` sources directly (type stripping, without a warning from 24.3); there is no build step.
- Install: `npm install`. Put the CLI on `PATH`: `npm link` from this clone. That is the only supported install: Node won't strip types in files under `node_modules`, so installing from git or a tarball doesn't work.
- Typecheck: `npm run typecheck`
- Unit tests: `npm test` (Vitest, `src/**/*.test.ts`)
- End-to-end tests: `npm run e2e` (Vitest, `e2e/**/*.e2e.test.ts`)

## Layout

- `src/cli.ts`: the `shipit-factory` entry point (`start`, `status`, `labels`, `request`).
- `src/*.ts`: one module per concern: `config.ts` (shipit.yml), `github.ts` (the only module that runs `gh`), `runner.ts` (the only module that spawns `claude`), `worktree.ts` (its git commands take turns per clone; it reuses a path only if it is one of the clone's worktrees), `queue.ts` (which ready issues and requests get the free slots: oldest first across repos; rule 4 conflicts), `resume.ts` (issues left `building` at start run again, in their slots), `blocked.ts` (what the factory writes when a run ends without DONE), `cleanup.ts` (removes a worktree once its PR is merged or closed), `repoHealth.ts` (whether a repo's issues may be claimed, and `labels`), `trust.ts` (whether a label the factory acts on was added by a collaborator with write access; F9), `status.ts` (`~/.shipit/status.json`, written each poll and read by `status`; also the one-factory-at-a-time lock), `stages.ts` (the intake stage table: `stageOf`, `promptFor`, `onReport`), `questions.ts` (question sub-issues: a request's criteria question, closing answered questions, the `Answers:` line), `unblock.ts` (a tracking parent's waiting slices get ready once their blockers close; the parent closes, with its worktree, once every sub-issue has), `intake.ts` (builds and creates a request issue; `request` and part 3's UI call it), `poll.ts` (one poll as a fixed list of steps; a later slice adds its step as one line).
- `src/*.test.ts`: unit tests, beside the code.
- `e2e/*.e2e.test.ts`: end-to-end tests that drive the real CLI.
- `e2e/harness/`: `createHarness()` makes a temp git repo with a bare `origin`, an isolated `HOME`, fake `gh` and `claude` first on `PATH`, and `shipit-factory` linked onto `PATH`. Each fake records its calls (`argv`, `cwd`), read back with `calls("gh")`. Fixtures: `setIssues()` gives the fake `gh` issues whose labels `gh issue edit` changes and `gh issue comment` comments on (read back with `issues()`, as `labels` and `comments`); `gh issue create` adds an issue with the next number in its repo (opened by `factory-bot`; an issue's `author` defaults to `owner`) and prints its URL, and `gh issue close` closes one; an issue's `parent` makes it a sub-issue (`gh api repos/<repo>/issues/<n>/sub_issues` lists them, each with its `author` as `user` and its repo as `repository_url`, and links one by its id, which `gh api repos/<repo>/issues/<n>` answers); an issue's `state` (default `OPEN`) filters `gh issue list --state`, and its `prs` answer the linked-PR `gh api graphql` query; its `labelEvents` answer `gh api repos/<repo>/issues/<n>/events` (default: `owner` added each label it has), and `setPermissions()` sets what `gh api repos/<repo>/collaborators/<user>/permission` answers (default: `owner` is admin; a user not listed gets HTTP 404), and `gh api user` answers `factory-bot`, the factory's own login; `setClaude()` sets the final `result` text and exit code of the fake `claude`'s stream-json output, for every run or (with an issue number) for that issue's run, with `holdUntil` a file it waits for first (`{issue}` in the path is the run's issue number), and with `creates` issues it adds to the fake `gh` (as shipkit opens questions); a run's issue is read from a `/buildkit #<n>` or `/shipkit <phase> #<n>` prompt; `claudePeak()` is the most fake `claude` processes alive at once. The default repo has run `/shipkit init` (`sdlcFiles()`), and every repo has every default `factory:*` label role on the fake GitHub unless `setRepoLabels()` says otherwise (read back with `repoLabels()`, after `gh label create`); `addRepo(name, files)` makes another clone with its own bare origin. `run()` kills a command after 20 s; `start()` runs one without waiting, for tests that act while it runs.

## Rules

- Write code that Node can strip: no `enum`, `namespace` or parameter properties (`erasableSyntaxOnly`), and import local files with their `.ts` extension.
- End-to-end tests never call the real `gh` or `claude`, and never read or write the real `~/.shipit`. Extend the fakes in `e2e/harness/` instead.
- Project rules (tracker, commits, checks): `docs/conventions/ai-sdlc.md`.
