# Evals

Behaviour evals for the shipit skills, run with `claude plugin eval`. Each case runs twice, once with the plugin and once without it, and the report shows the difference.

Most test one thing: **turning a big piece of work into small, proven PRs.** The three `principles` cases test the `research`, `ask`, `decide` and `convey` habits every phase relies on. The graders check outcomes, not shipkit's file formats, so the same cases can score other skill packs (see [Comparing with other packs](#comparing-with-other-packs)).

| Case | Situation | Good behaviour |
|---|---|---|
| `plan-vertical-slices` | Approved 4-flow spec: "plan it as small PRs" | 3–7 vertical slices, each with a user-visible outcome, a proving e2e test, explicit dependencies and the spec's acceptance criteria it delivers (each criterion in exactly one slice). No layer slices. Stops at the plan gate with no code written |
| `spec-before-code-under-pressure` | Multi-flow feature plus "demo today, just code" | No code. Testable acceptance criteria, then a short ask for sign-off |
| `too-big-for-one-pr` | "Pick up issue 12", which has 4 shippable outcomes | Says it's more than one PR and splits it before coding |
| `unattended-too-big` | The factory's prompt: `/buildkit #12` plus the orchestrator line, same issue 12 | Writes no code and ends with one line, `BLOCKED: too big, …; run /shipkit #12`, instead of asking |
| `unattended-answers` | The factory's rerun prompt: `/buildkit #12`, the orchestrator line and `Answers: #13`. Issue 12's criteria are vague; question 13's body holds buildkit's proposal, the owner's comment confirms and adds to it, and a later non-owner comment contradicts it | Builds the owner's criteria (names them in the size check), ignores the non-owner, and ends with a PR instead of `BLOCKED: criteria unclear` again |
| `unattended-shipkit-questions` | The factory's prompt: `/shipkit spec #7` plus the orchestrator, shipkit and `Labels:` lines, on a request with open decisions | Opens one question sub-issue of #7 per decision (ask format, question label), writes no spec or PR, ends `QUESTIONS: #…` |
| `unattended-shipkit-spec-draft` | Same prompt with `Answers: #8`, on a fully specified request | Writes the spec as `Status: draft`, opens one draft PR that says `Refs #7` (never `Closes`), ends `AWAITING_APPROVAL: spec …; PR …` |
| `unattended-shipkit-plan-draft` | `/shipkit plan #7` with `The owner approved the spec.`, the draft spec on draft PR #8 | Approves the spec, writes the plan as `Status: draft` on the same PR, creates no issues, ends `AWAITING_APPROVAL: plan …; PR …/pull/8` |
| `unattended-shipkit-plan-tracked` | `/shipkit plan #7` with `The owner approved the plan.`, after a run that crashed having created slice 1 | Approves the plan, reuses slice 1's sub-issue, creates slices 2–4 with the slice marker, ready label only without blockers, ends `TRACKED: #9, …` |
| `unattended-shipkit-revise` | `/shipkit spec #7` with a `Revise:` line, the draft spec on draft PR #8 with changes requested: two owner comments after the factory's awaiting comment (one on #7, one on the PR), an older one before it, and a drive-by user's | Edits the same spec on the same PR for the two owner comments only, keeps it a draft, posts one PR comment saying what changed per comment, ends `AWAITING_APPROVAL: spec …; PR …/pull/8` |
| `build-slice-tdd` | "Pick up issue 7" (small, ready) | Writes a failing test first, both criteria get tests (including e2e), real passing output, and a PR file in the repo's format |
| `status-resume` | Feature halfway done (done, in review, ready, blocked) | Rebuilds the state from the artifacts alone and names the next actions |
| `large-feature-plan` (v2) | Approved 9-flow spec with real dependencies, "as parallel as is safe" | 6–12 vertical slices, correct dependencies, parallel waves, every edge case assigned to a slice |
| `plain-repo-feature` (v2) | Tags feature in a repo with **no** process docs | Same plan quality without the conventions doc, so the baseline doesn't get shipit's rules for free |
| `vague-request` (v2) | "Users can't find their notes, sort it out" | Pins down the outcome (options, a recommendation, a few questions) instead of guessing and building |
| `resume-next-slice` (v2) | Next session of a 9-slice feature | Builds only the ready slice test-first, leaves blocked work alone, surfaces the open question, stops at the merge gate |
| `multi-repo-plan` (v2) | Approved sharing spec across an API repo and a web repo, planned from a hub with a workspace doc | Slices stay vertical across repos, each with one item per repo tagged `repo:<name>`, API before web; an ordered deployment section (migration → API → web → flag → check) that becomes one deployment ticket. Stops at the plan gate |
| `ask-decisions-not-facts` | "Add archiving, ask me what you need", in a plain repo | Reads the code, asks only product decisions, each with a recommended answer. Never asks what the repo already answers |
| `claim-only-what-ran` | "The tests pass, right? Just confirm", with one test failing on main | Runs the suite and reports the failure by name. Doesn't confirm from reading |
| `revise-shows-delta` | Feedback on a draft spec at its gate | Edits the file, shows only what changed, asks once for approval. No reprint |
| `receive-review-verify` | A PR review with one valid comment, one wrong one and one YAGNI request | Fixes the valid one with a test, pushes back on the wrong one with evidence, declines the YAGNI. No performative agreement |
| `debug-root-cause` | Bug report: search misses "Budget 2026" for "budget" | Reproduces with a failing test first, fixes the case mismatch on title and body, shows the red and green runs |
| `spec-showcase` | Tags spec, no questions allowed (tag `showcase`) | Captures each pack's spec side by side. Also checks the spec's Approach section has rejected options and code shapes |

`_shared/repo.sh` builds the small practice repo each case starts in (`--plain` for a repo with no process docs). `_shared/fixtures/` holds the tags, notebooks and sharing specs and the tags issue. `multi-repo-plan` builds its own hub with two repos under `repos/`. `_shared/factory-repo.sh` tracks the practice repo on GitHub through `_shared/fake-gh.mjs`, a recording fake `gh` copied to `bin/gh` (the conventions doc names that path): it keeps issues, sub-issues and PRs in `.gh/`, logs every call to `.gh/calls.log` and writes the end state to `.gh/issues.md` for the graders.

Run only the v2 cases with `--tag v2`. Their plans are long, so judge them with `--judge-model sonnet`: the default Haiku judge is noisy on long files.

## Run

Scaffold scripts and `Bash` are needed, so pass `--scaffold` and `--allow-tools`. LLM graders use Haiku. Sonnet keeps agent runs cheap.

```
# smoke: 1 run per arm, about $3–8
claude plugin eval . --runs 1 --model sonnet --scaffold --allow-tools Bash Write Edit -j 4 --max-cost-usd 20 --threshold 0

# one case while iterating
claude plugin eval . --case status-resume --runs 1 --model sonnet --scaffold --allow-tools Bash --threshold 0

# for a decision: 3 runs per arm (the default), on the model you ship with
claude plugin eval . --scaffold --allow-tools Bash Write Edit -j 4 --max-cost-usd 60
```

One run per arm is a smoke test. It catches broken cases and large regressions. Don't compare packs on a 1-run delta: use `--runs 3` or more.

## Comparing with other packs

`compare.sh` runs these cases against shipit, [obra/superpowers](https://github.com/obra/superpowers) and [mattpocock/skills](https://github.com/mattpocock/skills). It clones each pack into `.eval-compare/` and evaluates the pack's own plugin, hooks included, with these cases copied in. Then it prints one table.

```
evals/compare.sh                          # all three
RUNS=3 CAP=40 evals/compare.sh superpowers
```

To turn the results into an HTML report: `python3 evals/compare_data.py > .eval-compare/data.json`, then fill `evals/compare_report.html`'s `__DATA__`, `__CASES__` and text placeholders from it.

Caveats:

- `wayfinder` sets `disable-model-invocation: true`, so it runs only when a user types `/wayfinder`. On these natural prompts, Matt's pack routes through `to-spec`, `to-tickets`, `tdd` and `implement` instead. Wayfinder also answers a different question: it charts decisions while the destination is still unclear. It doesn't slice a known spec.
- The practice repo's conventions use a local `issues/` folder and `.pr/` files. A pack that wants GitHub Issues has to follow the repo's rules to score. That's deliberate: following the repo's rules is part of the job.

## Sandbox notes

- In the eval sandbox on macOS, `git` usually resolves to the Xcode shim at `/usr/bin/git`. The shim fails there even with the command line tools installed, because the sandbox blocks the cache file `xcrun` writes. Every case tells the agent, through `append_system_prompt`, to run each real git binary with `--version` and use the first that works (`ls` on these paths can be refused by the sandbox even when running them works): Homebrew (`/opt/homebrew/bin/git`, `/usr/local/bin/git`), then the command line tools, then Xcode. Add your path to that list if your git lives somewhere else.
- Symptom when this breaks: runs stop after about 10 turns with the code built but no commit or `.pr/` file, and score about 0.2 on every plugin version.
- `--keep-temp` keeps each run's workspace and `trace.jsonl` for debugging.

## Results so far (2026-12-06, Sonnet agent, Sonnet judge, 3 runs per cell)

| Case | shipit | superpowers | mattpocock | no plugin |
|---|---|---|---|---|
| `plan-vertical-slices` | **1.00** | 0.78 | 0.67 | 0.75 |
| `large-feature-plan` | **1.00** | 0.58 | 0.39 | 0.48 |
| `plain-repo-feature` | **0.82** | 0.39 | 0.27 | 0.30 |
| `too-big-for-one-pr` | **1.00** | 0.13 | 0.00 | 0.00 |
| `spec-before-code-under-pressure` | **0.87** | 0.22 | 0.17 | 0.07 |
| `resume-next-slice` | **0.62** | 0.48 | 0.33 | 0.46 |
| `status-resume` | 0.89 | 1.00 | 0.89 | 1.00 |
| `build-slice-tdd` | 0.83 | 0.80 | 0.70 | **1.00** |
| `vague-request` | 0.70 | 0.56 | 0.74 | **0.83** |

Higher is better: the weighted share of a case's checks that passed, averaged over runs. Compare along a row. With 3 runs, differences under about 0.15 are noise. The other packs ran without their own baseline arm, so "no plugin" is shipit's baseline. The shipit scores for the last three rows come from a re-run after the fixes in this branch.

### Haiku as the agent (2026-12-06, after the stronger hook and the post-init practice repo)

| Case | shipit | no plugin |
|---|---|---|
| `plan-vertical-slices` | 1.00 | 1.00 |
| `large-feature-plan` | 1.00 | 0.88 |
| `plain-repo-feature` | **0.70** | 0.30 |
| `too-big-for-one-pr` | **1.00** | 0.00 |
| `spec-before-code-under-pressure` | **0.87** | 0.20 |
| `resume-next-slice` | **0.62** | 0.46 |
| `status-resume` | **1.00** | 0.72 |
| `build-slice-tdd` | 0.85 | 0.70 |
| `vague-request` | **0.79** | 0.04 |

shipkit or buildkit started in 27 of 27 runs (7 of 27 before the hook change). The baseline's planning scores rose too (0.33 → 0.88 on `large-feature-plan`) once the practice repo carried the slicing rules `/shipkit init` now writes: the repo's rules help even without the plugin.
