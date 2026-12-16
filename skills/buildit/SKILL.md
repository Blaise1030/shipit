---
name: buildit
description: >
  Use when the user types /buildit, or asks to pick up one tracker item, issue, slice or well-defined task and take it to a ready-for-review PR — build it test-first, prove it, and loop on review — or to resume or re-review a PR already in progress. /shipit calls it once per slice. Checks size first: an item with more than one outcome that could ship on its own is several PRs, and goes to /shipit to be planned into slices.
---

# BuildIt

Takes one piece of work to a PR a human can merge, in two phases, one file each. A phase is read only when it runs.

```
BUILD → REVIEW ↺ → 🧑merge
```

- [build.md](build.md): test-first, until every acceptance criterion has a passing test. Tests follow [writing-good-tests.md](writing-good-tests.md).
- [review.md](review.md): prove it with real check output, open a draft PR, run one review pass (code+design, comprehension, security if needed) and fix every Blocker, Major and Nit in it; only a fixed Blocker earns a re-check of the fix commits (max 3 passes).

## Requires

These skills must be installed beside this one. Check they're listed before starting; if one is missing, say which and stop. Don't substitute a self-review or skip the step.

**Load each skill when its step comes up, not up front.** Listed is enough to start. The How to work block in the project's agent instructions covers routine steps; open a skill when you reach the moment in its row.

| Skill | Load it when |
|---|---|
| `research` | you start an unfamiliar area, or trace a bug or value to its source |
| `ask` | you have a question for the human, or a project rule is missing |
| `decide` | you choose between options, claim something passes, or something breaks |
| `convey` | you write the PR description or a report the human reads |
| `elephant-goldfish-review` | fresh eyes on the tests (build.md) and the PR (review.md, pass 1), and resolving findings (review.md § PR findings) |
| `showit` | review.md, only when the change touches UI |

Tools: git, and a subagent tool for the fresh code and security reviewers. Without one, say so in the PR and ask a human for those reviews instead of reviewing your own work. The tracker CLI, code review and security review tools come from the project rules.

## Project rules

The phase files hold the process. The project's own rules decide the rest: tracker and labels, integration (branch names, bases, building on unmerged work), commit and PR format, how a PR requests review, required checks, test locations, ownership, review and security rules, and where demos go. With more than one repo, these are the rules of the repo you're building in.

Read them from the project's SDLC conventions doc. Find it from the root agent instructions (`CLAUDE.md` or `AGENTS.md`); `/shipit init` creates it at `docs/conventions/ai-sdlc.md` by default. If the project has none, suggest `/shipit init` and stop (under an orchestrator, end `BLOCKED: missing rule SDLC conventions doc; run /shipit init`). When a phase needs a rule the project doesn't state, ask the human and stop that piece of work (under an orchestrator, end `BLOCKED: missing rule <name>`). Never fill the gap with a common convention.

## Invocations

| Invocation | Does |
|---|---|
| `/buildit <item or task> [--build-model <m>] [--review-model <m>]` | **Before building**, then build.md, then review.md, then stops at the merge gate |
| `/buildit` | Resume: the first matching row of **State** decides |
| `/buildit build <item>` | **Before building**, then build.md only |
| `/buildit review <PR>` | review.md only, on an existing PR or branch |

## Models

Two models can be set: the **build model** (build.md's builder subagent) and the **review model** (every fresh-eyes, code and security reviewer, and `test_critic`). For each, the first that's set wins: the flag for this run, then the project's `Models` rule, then the session's model.

- Flags: `--build-model <m>` and `--review-model <m>`. Every `/buildit` and `/shipit` invocation accepts them, resume included. They last for that one invocation: to keep a model across sessions, put it in the `Models` rule. `/shipit` passes both into each slice prompt.
- Values are the subagent tool's model names: `haiku`, `sonnet`, `opus`, `fable`. This is the one list; other files point here. When the run starts, check both values (flag or rule) before any work. Any other name: stop before building or reviewing anything, and name the valid values. Don't fall back to the session model.
- Unset everywhere is not a missing rule: use the session's model and don't ask.
- You, the runner, stay on the session's model: you size the work, sort review findings and meet the merge gate.
- Say the models in use in your first status line and in the PR's Cost section: `Models: build <m|session> · review <m|session>`.

## Before building

Do both checks before build.md, every time. Neither one can be skipped because the work looks obvious.

**1. Is it small enough?** Count the user-visible outcomes in the acceptance criteria (or the request, if there are none). An outcome is something a user can do or see that could ship and be useful on its own. Criteria that only make sense together, like pin and unpin, are one outcome. Then, before writing any code, print one line:

```
Size check: <n> independently shippable outcomes (<list>) → OK, one PR
Size check: <n> independently shippable outcomes (<list>) → too big, stopping: run /shipit <item>
```

It's too big, and you stop, if any of these is true:

- More than one outcome could ship on its own.
- It won't fit in one reviewable PR.
- It needs a product or design decision nobody has made yet.
- It changes an interface other code depends on (an API, a data format, a schema), or code more than one owner reviews.

When it's too big, say which of these applies (`→ too big, stopping: <reason>` for the last three), list the outcomes as candidate slices, and offer to write the spec and plan with `/shipit`. Don't build. Don't trim the work to make it fit. Only if the human then explicitly asks, build the first outcome alone as one slice, and say the rest still needs planning.

| Excuse for skipping the size check | Answer |
|---|---|
| "It's small", "it's fully specified", "it's just a few functions" | Size is the number of outcomes, not lines or clarity. Four clear outcomes are four PRs |
| "Splitting is overhead; one PR is faster" | One big PR is slower to review and harder to revert. The plan takes minutes |

**2. Is the expected outcome clear?** You must be able to write each acceptance criterion as Given/When/Then, with an outcome a test can check. If the item has criteria, read them back and check. If they're missing, vague ("works well", "handles errors", "faster") or say what to build but not what should happen, propose criteria as Given/When/Then for the human to confirm or correct, and start building only once they confirm. Don't guess an outcome.

**Under an orchestrator.** An orchestrator calls buildit with this line in the prompt: `You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.` `/shipit` sends it to each slice, and so can any loop that runs buildit unattended. Then no stop waits for a human. Each stop that would ask one ends the run with a Report line (§ Report) instead:

| BuildIt would… | Under an orchestrator |
|---|---|
| Size check says too big, offer `/shipit` | `BLOCKED: too big, <n> outcomes (<list>); run /shipit #<n>` |
| Propose criteria and wait for confirmation | `BLOCKED: criteria unclear; proposed: <Given/When/Then…>` |
| Ask for a missing project rule | `BLOCKED: missing rule <name>` |
| Ask the human to merge | `DONE: PR <url>; …` (unchanged) |

If check 1 or 2 ends `BLOCKED`, write no code. In these lines `#<n>` is the item's number, not the outcome count. For any other reason to stop in check 1, end `BLOCKED: too big, <reason>; run /shipit #<n>`. A `/shipit` slice (its prompt contains `You are building one slice of`) was already sized and its criteria approved: print `Size check: shipit slice → OK, one PR` and go on to check 2. Any other orchestrator's item gets the full size check.

**Answers.** When the prompt has a line like `Answers: #a, #b`, the owner has answered the question sub-issues it names: each one's body holds the criteria you proposed, and its comments hold the answers. Read the body and comments of each sub-issue it names, and only those. Take answers only from comments by someone who can write to the repo (on GitHub, `write`, `maintain` or `admin` permission; elsewhere, the owners in the project's rules); ignore the rest. When those comments disagree, the latest wins. The criteria confirmed or corrected there are the item's confirmed criteria: a bare confirmation confirms the proposal in the body, and a correction replaces the criterion you proposed. The size check counts outcomes from them, and check 2 takes them as confirmed, so don't end `BLOCKED: criteria unclear` for criteria the answers settle. Only a criterion the answers still leave unclear ends `BLOCKED: criteria unclear; proposed: …` again.

## State

Nothing is stored except the branch, the PR and the tracker item.

| Check | Next |
|---|---|
| No branch for the item | build.md |
| Branch with commits, no PR | review.md, from **Prove it** |
| PR with no review summary comment yet | review.md, pass 1 |
| PR draft, red, or with unaddressed Blockers | review.md: fix the open Blockers, then re-check them (§ Stop) |
| PR ready, every required check passing, no unaddressed Blockers | Merge gate: ask the human to merge |

## Done

Every item, with evidence:

- The end-to-end test is committed at the planned path and passing (the output is in the PR).
- A unit test for every acceptance criterion, passing.
- `test_critic` found no criterion without a test and no test that can't fail.
- Every required check passing on the final commit (the output is in the PR).
- The PR is ready for review, every required check passes (from your own run, as the project's rules say), no unaddressed Blockers remain, and the PR closes the tracker item (`Closes #<id>` on GitHub). Contested items, and Majors or Nits a re-check reported, left for the human are fine.
- A demo is saved, if the change touches UI.
- The PR body has a `Deploy:` section: `merge only`, or each step the change needs at deploy time beyond merging (a migration, config, infra, a flag, an order against another deploy). Don't edit the feature's deployment item: release.md collects these.
- When Cost recording is on (default when unset): the PR body's **Cost** section is filled, with one appended Run block for each run, grouped by phase (Build, Review, Demo, Total), and each phase row shows session time, tokens used, cached tokens, uncached tokens and estimated cost (`unknown` for anything the host does not report); and (if finishing Clean) the Report line includes `cost $<total|unknown>`. Prefer host-reported spend; else the session UI; else `unknown`. Never invent a number. When Cost recording is off, omit the Cost section fill and omit `cost` from DONE.

## Report

When called by an orchestrator such as `/shipit`, end with exactly one line:

```
DONE: PR <url>; e2e <path>; review passes <k>; fixed/rejected <n>/<m>; shared seams <list|none>; demo <path|n/a>; deploy <merge only|n steps in the PR>; cost $<total|unknown>
BLOCKED: <what blocks you>; <command output>; <what you need from a human>
```

A stop in the orchestrator table in § Before building uses that table's `BLOCKED:` form, not this generic one.

Include `; cost $<total|unknown>` only when Cost recording is on. When it is off, stop after `deploy …`.

When run alone, present the PR in a short brief and ask the human to merge it.

## Always

- `/buildit` counts as permission to commit, push and open a PR for this work. It never merges, tags or deploys.
- When the item is blocked, comment the blocker on it, mark it blocked, and stop.
- Append one line to the project's trial log for anything that needed a human, failed or was slow: date, phase, item, what happened. Cost lines for finished PRs are written once in review.md Finish (not again here).
