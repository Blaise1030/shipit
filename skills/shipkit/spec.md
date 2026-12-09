# SPEC

**Goal:** an approved spec whose acceptance criteria can each become a test.
**In:** an idea, or a tracker item.
**Out:** a spec from [templates/spec.md](templates/spec.md), saved where the project keeps specs.

The template's `<!-- skill: … -->` flags name the skill to load for that section. Load it when you write the section, then delete the flag.
**Gate:** 🧑 approve the spec.

No code, scaffolding or dependency installs before the spec is approved, even under a deadline (see [Under a deadline](#under-a-deadline)). Reading the project is fine.

1. **Explore.** Research the area the idea touches. With more than one repo, find and survey the repos first ([workspace.md](workspace.md) § Per phase). If the idea covers several independent parts (say chat, billing and analytics), say so now and split it: one spec per part, the first part first.
2. **Pin down intent:** who it's for, what they're trying to do, what success looks like, and the constraints. Ask in rounds until nothing is silently assumed. Under an orchestrator, open each question as a sub-issue and end `QUESTIONS:` instead (SKILL.md § Under an orchestrator).
3. **Write your understanding back:** the outcome, the constraints, the success criteria, what's in and out of scope, what the human said versus what you assumed. Confirm it before writing the spec file.
4. **Propose 2–3 approaches,** recommended one first, and write the chosen one into the spec's Approach section with the shapes it adds or changes. In an existing codebase, fix only the problems that get in the way of this work.
5. Read the conventions for every area the feature touches, and list those areas in the spec.
6. Write each flow as `actor does X → sees Y`. Every flow must be observable through the product's UI or API.
7. Give each flow Given/When/Then acceptance criteria that a test can check, each with an id (`F1.1`, `F1.2`, …) so the plan can give it to a slice. Anything that can't be tested goes under Out of scope or Open questions.
8. If the work started from a tracker item, link the spec on it.
9. **Fresh eyes:** `elephant-goldfish-review` on the spec (`comprehension`, `zoom_out`), each goldfish on the review model (`buildkit` SKILL.md § Models). Resolve every finding.
10. **Cost.** If Cost recording is off, omit or blank the `Cost:` line and skip the trial log cost line. If on (default when unset): fill the spec's `Cost:` line for generating this file (writing + fresh-eyes). Prefer host-reported session spend for the phase; else what the session UI shows; else `unknown`. Never invent a number. Append one trial log line: `YYYY-MM-DD | spec | <path> | cost $<n|unknown> | <model> · review <model> | <note>`.
11. Present the spec at its gate: the file's path and a short brief (what it does, what's open, the review's resolutions, and cost). Ask: "Approve this spec, or what should change?" Stop. Approving the idea in chat isn't approving the spec: only a reply to the written spec is. Under an orchestrator, don't ask: push the draft to the feature's PR and end `AWAITING_APPROVAL: spec <path>; PR <url>` (SKILL.md § Under an orchestrator).

## Under a deadline

When the human says to skip the spec or just start coding because time is short, keep the gate and make it fast:

- Acknowledge the deadline in one line. Don't lecture about process.
- In the same reply, write a one-screen spec: each flow as `actor does X → sees Y` with its Given/When/Then. Put your recommended answer inline for each open decision instead of asking a round of questions. Steps 2–4 fold into this; the other steps still apply.
- End with a short ask for sign-off (not a second paste of the file): "Reply `go` to approve and I'll build flow 1 first." Stop. `go` is a reply to the written spec, so it approves it.
- If the human repeats the override instead of approving, build only the first flow, through `buildkit`, and log the skipped spec gate in the trial log. The other flows wait for an approved spec.
