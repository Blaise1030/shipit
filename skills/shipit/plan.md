# PLAN

**Goal:** a slice plan the human approved, mirrored in the tracker.
**In:** a spec with `Status: approved`. If it isn't approved, present it at the spec gate.
**Out:** a plan from [templates/plan.md](templates/plan.md), saved where the project keeps plans. Plus a parent tracker item and one item per slice.

The template's `<!-- skill: … -->` flags name the skill to load for that section. Load it when you write the section, then delete the flag.
**Gate:** 🧑 approve the plan.

## Slice

A slice is one flow from the spec, end to end: from the entry point to the observable outcome, through every layer that flow needs and nothing more. It ships as one reviewable change and carries a test that proves the flow.

- **Slice 1 is the walking skeleton:** the thinnest end-to-end version of the main flow. It creates the schema and types the later slices extend, and lays down, as a stub, every shared seam that two or more later slices' `Touches:` would otherwise all edit (a schema column, a type, a route, a registry entry), so later slices mostly add files of their own and run in parallel. Stubs only: no behaviour a later slice owns, and slice 1 stays the thinnest flow, not a foundation slice.
- **Split by flow, never by layer.** There are no "database", "API", "types" or "foundation" slices. If a flow is too big, ship its happy path first and its edge cases as later slices.
- **Dependencies are slice ids,** listed only when the flow really needs the other slice, or marked `(overlap)` by the overlap check below. Slices that don't depend on each other run in parallel.
- **No end-to-end harness yet?** Then slice 0 sets one up: a runner, one smoke test that runs in CI, and a short conventions note. Every other slice depends on it.
- **Give every acceptance criterion to exactly one slice.** Copy it into the slice verbatim, with its spec id. A criterion with no id gets the next free one (`F2.3`). When a flow is split across slices, its criteria are split too: the happy path's criteria go to the first slice, each edge case's to the slice that builds it. The slice's unit tests are its criteria, one test each.
- **The plan doesn't invent criteria.** If a slice needs a behaviour no criterion covers, the spec is missing it: stop, add it to the spec, and take the spec back to its gate before planning on.
- **Waves.** Group the slices into waves: wave 1 is every slice with no dependencies, and each later wave is every slice whose dependencies are all in earlier waves. The critical path is the longest dependency chain. Fewer waves means more slices are ready together (Dispatch still runs at most 3 at once). More than 3 waves, not counting slice 0, needs a one-line reason in the plan.
- **Check overlaps before the gate:** `Touches:` lists file paths, not areas. For every pair of slices with no dependency path between them, compare their `Touches:`. For each file both slices touch, pick one fix: move the shared edit into slice 1; add a dependency marked `(overlap)`, the one kind of dependency a flow doesn't need; or note it as add-only, low risk (both only add lines, such as entries to a list). An overlap with no fix is a plan defect: fix it before presenting. In the same pass, check each pair for a `(describes)` dependency (next rule).
- **A slice that describes another slice's behaviour depends on it,** even when they touch no file in common: an agent guide, a help article, landing copy or a changelog line about a flag, a message or a limit another slice adds or changes. Built in parallel off a base without that behaviour, it describes the old behaviour. Mark the dependency `(describes)`.
- **Check coverage before the gate:** list each spec criterion id with its slice. Any criterion with no slice, or with two, is a plan defect: fix it before presenting.
- **Fill in for each slice:** the owner and any shared seams, from the project's ownership rules.
- **More than one repo?** Each slice lists one item per repo it touches ([workspace.md](workspace.md) § Per phase).

## Deployment

Once the slices are planned, write the plan's **Deployment** section: the steps that take the feature to production, in order. It becomes one tracker item that the human works through at release.

- **One step per line:** what to deploy, which repo or deployable, the slices it ships, and a short reason for its place in the order ("before the API deploy: the API reads the new column").
- **The order comes from the project's Deployment rule** (with more than one repo, the workspace's Deployment rule orders the repos and each repo's rule orders its own steps). Common shape: schema and config first, then shared packages, then the code that reads a new thing before the code that writes it, then the switch (a flag flip or a cutover) alone and last, then checks after the deploy.
- **Never invent a step or a dependency.** Each line comes from the spec, the plan or the code. An open one ends with `⚠️ confirm <owner>`.
- **Nothing to order?** If merging deploys and no slice needs a manual step, the section is one line, `Merge only: <why>`, and there's no deployment item.
- **No Deployment rule?** Don't stop the plan for it. If the spec needs no manual step, write `Merge only (⚠️ confirm the Deployment rule)`. Otherwise write the steps it needs with `⚠️ confirm <owner>` on the order. Either way, ask for the rule at the plan gate, next to the approval question.
- **After tracking, the deployment item is the live copy.** Don't edit the plan's section again.

**Fresh eyes:** `elephant-goldfish-review` on the plan (`zoom_out`, `design_critic`), each goldfish on the review model (`buildit` SKILL.md § Models), with the project's architecture rules as the rules it must follow. Ask them also: could any dependency be removed by moving a shared edit into slice 1? Resolve every finding.

**Cost.** If Cost recording is off, omit or blank the `Cost:` line and skip the trial log cost line. If on (default when unset): fill the plan's `Cost:` line for generating this file (writing + fresh-eyes). Prefer host-reported session spend for the phase; else what the session UI shows; else `unknown`. Never invent a number. Append one trial log line: `YYYY-MM-DD | plan | <path> | cost $<n|unknown> | <model> · review <model> | <note>`.

Present the plan, with the criteria coverage list, the overlap list and its fixes, the number of waves and the critical path, the goldfish findings and their resolutions, and cost, and ask for approval. Stop. On approval, set `Status: approved (<date>)`. Under an orchestrator, don't ask: push the draft to the feature's PR and end `AWAITING_APPROVAL: plan <path>; PR <url>`. Only the prompt's approval line approves (SKILL.md § Under an orchestrator).

## Track

Use the project's tracker. If the project doesn't name one, ask. Under an orchestrator, track with the changes in SKILL.md § Under an orchestrator (the prompt's issue is the parent, slices matched by title, the prompt's slice marker if it names one, the prompt's labels) and end `TRACKED:`.

1. **Parent item:** the feature name, linking the spec and the plan.
2. **One item per slice,** linked to the parent the way the tracker links child work: on GitHub, a **sub-issue** of the parent (`gh api -X POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<the child's numeric id, not its number>`), in slice order. Don't also list the slices as a checklist in the parent's body: the sub-issue list is the one view of progress. The body is the slice section copied as written, then the definition of done, then `Blocked by: <ids>`. Give the project's ready label only to slices with no open blockers. With more than one repo, the repo items are tracked and labelled instead ([workspace.md](workspace.md) § Track).
3. **One deployment item,** unless the Deployment section is `Merge only`: titled `Deploy <feature>`, its body the Deployment section as checkboxes, then `Blocked by:` every slice item. Link it to the parent like a slice (a sub-issue on GitHub), last. It never gets the ready or blocked label: agents don't deploy, and the human works it at release. The human closes it once every step is ticked.
4. Write each tracker id back into the plan.
5. Commit the spec and the plan, and open a PR for them as the project's rules say. Slices don't wait for that PR to merge.
