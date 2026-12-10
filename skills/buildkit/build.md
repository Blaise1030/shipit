# BUILD

**Goal:** the work working, with a test written first for every acceptance criterion.
**In:** one item (a tracker item, a `/shipkit` slice, or a confirmed task) with acceptance criteria and no open blockers. Its base and branch come from the project's integration rules.
**Out:** commits on the item's branch, with every acceptance criterion covered by a passing test.
**Gate:** none. Go straight to review.md.

0. Before step 1, record this phase's start: the session time and, when the host reports it, its token usage counters. Step 9 turns the delta into the Build usage snapshot. Under **Builder subagent**, the runner records it before dispatching the builder.
1. Read the item and any spec and plan sections it links to. SKILL.md's **Before building** checks have already run, so the work fits one PR and its expected outcome is confirmed. If a blocker is still open, mark the item blocked and stop.
2. If it's a tracker item, claim it: remove the ready label and comment which branch you're working on.
3. Work in an isolated workspace on the branch the project's integration rules give you.
4. Read the conventions for every area you'll touch, including where tests live.
5. Build test first, in this order:
   1. Write the item's end-to-end test and watch it fail, saving the run as in § The cycle step 2.
   2. For each acceptance criterion, run the cycle below.
   3. The end-to-end test passes last.
6. When something breaks, follow **When something breaks** below rather than guessing.
7. Make small commits in the project's commit format.
8. **Fresh eyes on the tests, before review.md:** `elephant-goldfish-review` with `test_critic`, given the acceptance criteria and the changed test files only, never the production code. Fix every criterion with no test and every test that couldn't fail, through the cycle below: the test must fail first.
9. **Snapshot this phase's usage for the PR Cost section.** At the start of this phase, note the session time and, when the host reports it, its token usage counters. At the end, write the delta to `usage-build.txt` in the item's evidence folder (`${TMPDIR:-/tmp}/buildkit/<item>/`, the same folder as the red runs): session time (wall clock, for example `12m 30s`), tokens used, cached (cache-read plus cache-creation tokens), uncached (tokens used minus cached, only when both are reported), and estimated cost. A builder subagent's host-reported usage counts in this phase; say if it is excluded. Any figure the host does not report is `unknown` — never invent one. review.md appends this as the Build row of this run; with no PR yet, the file carries it to the later review run.

## Builder subagent

A build model is **set** when a flag or the project's `Models` rule names one (SKILL.md § Models). With no build model set, build in this session, steps 1–8 as above. With one set, you are the runner:

1. Run steps 1–3 yourself: read, claim, and set up the workspace and branch.
2. Dispatch one builder subagent with `model: <build model>`, briefed with [templates/builder-prompt.md](templates/builder-prompt.md), never the session's history. It runs steps 4–7 and ends with `DONE` or `BLOCKED`.
3. On `DONE`, run step 8 yourself: `test_critic`, on the review model. Fix its findings yourself, through § The cycle, on your own model. Don't start another builder.
4. **Accept** only with evidence: the saved red-run file of each new test (open each one: it exists in the item's evidence folder, names that test, and fails on an assertion, not an error; otherwise it's missing), the green run of the tests the project requires, and your `test_critic` findings resolved. If any is missing, take over for that part: a test with no red run is redone through § The cycle.
5. **Take over** on `BLOCKED` (including 3 failed fixes on one problem) or on missing evidence: finish the build yourself, on your own model, from its commits. First delete any production code in them that has no red run. A problem it reported as 3 failed fixes gets one fresh budget of 3 from you; if that fails too, **When something breaks** applies: stop and mark the item blocked.
6. Log every takeover in the trial log: `YYYY-MM-DD | build | <item> | takeover | build <model> | <reason>`.

## The rule

**No production code without a failing test first.** Code written before its test gets deleted, not kept as a reference or adapted: you'd be testing after. Exploring first is fine; throw the exploration away, then start the cycle. A do-nothing stub that only lets a test reach its assertion is allowed.

## The cycle

For each behaviour:

1. **Red.** Write one test for one behaviour, named for what the code should do. Read [writing-good-tests.md](writing-good-tests.md) before writing or changing any test: name the break the test catches, and exercise the real thing, not a mock.
2. **Watch it fail.** Run that test alone. It must fail, not error, with the message you expected, because the behaviour is missing rather than because of a typo. A missing function or export is an error, not a failure: add a do-nothing stub, so the assertion is what fails. If it passes straight away, it tests something that already exists: fix the test. If it errors, fix the error and run it again.
   - **Save the run that fails on its assertion,** unedited, in the item's evidence folder outside the repo: `d="${TMPDIR:-/tmp}/buildkit/<item>"; mkdir -p "$d" && <cmd> 2>&1 | tee "$d/red-<test>.txt"`. One folder per item, so parallel slices don't collide. review.md pastes these files into the PR.
   - **If a test's name or assertion changes later** (after a review, say), watch it fail again and save that run over the old one, so the PR shows the red run of the test as it is now. To make it fail, stub or break the code, then restore it (`git checkout -- <file>`) and watch the test pass before committing.
3. **Green.** Write the least code that makes it pass. Nothing the test doesn't ask for.
4. **Watch it pass.** Run it again, with the tests around it. A test that still fails means fix the code, not the test.
5. **Refactor.** Remove duplication, improve names, extract helpers. No new behaviour. Stay green.

Run the narrowest tests while you iterate: the one test, then its file. Before moving on to REVIEW, run the tests the project's verification rules require before a PR. That is the project's suite for this change, not necessarily every test: the project's rules say which, and when it runs the rest. Report any failure by name, even one you didn't cause.

## When something breaks

**No fix before you know the root cause.** Follow the `decide` skill's debugging method: a feedback loop that goes red on this bug, reproduce and minimise, ranked hypotheses tested one at a time, then a failing regression test and one fix. **After 3 failed fixes, stop** and say so in the item: the design is probably wrong.

## Stuck

| Problem | Do this |
|---|---|
| Don't know how to test it | Write the API you wish existed, then the assertion first |
| The test is too complicated | The design is. Simplify the interface |
| Everything has to be mocked | The code is too coupled. Inject the dependency |
| Test setup is huge | Extract helpers. Still huge? Simplify the design |

## Test first, even under pressure

| Excuse | Answer |
|---|---|
| "Half the code is already written, so I'll finish it and test afterwards" | Write the failing tests for the criteria first, then make the existing code pass them. Untested code proves nothing |
| "Too simple to test" | Simple code breaks. The test takes a minute |
| "I'll write the tests after" | A test written after passes at once, which proves nothing. You never saw it catch the bug |
| "I already tested it by hand" | A manual check leaves no record and can't be re-run. Write the test |
| "Deleting what I wrote wastes time" | That time is spent either way. Keeping code you can't trust is the waste |
| "The demo is in 20 minutes" | One test per criterion takes minutes. A demo without tests is a claim, not evidence |
| "The human said tests can come later" | If they waive tests, the work isn't done. Say so in the item and the PR; don't call it done |

**Start over** if you notice any of these: code before its test, a new test that passed at once, a failure you can't explain, or "just this once".
