---
name: ask
description: >
  Use whenever you need something from the human: questions, clarifications, open decisions, a missing project rule. Ask only decisions that change what gets built, as a design tree worked in rounds, each question numbered with why it matters and your recommended answer; write answers back into the artifact; ask and stop when a rule is missing. shipkit, buildkit and demokit assume it throughout.
---

# Ask

**Ask only what the human must decide, and make each answer cheap.** Research first (the `research` skill): anything you could look up isn't a question.

## Which questions

<!-- From obra/superpowers `brainstorming` § The Conversation (MIT, © 2025 Jesse Vincent) -->
> Ask a question only when the answer would change what gets built and neither the request nor the project answers it. Otherwise, state your call and your reason as a proposal they can correct, and move the work forward. Process steps are always your calls: writing things up, where files go, looking further, how to show something. Do them and say so.

<!-- From github/spec-kit `/clarify` (MIT, © GitHub, Inc.) -->
> Only include questions whose answers materially impact architecture, data modeling, task decomposition, test design, UX behavior, operational readiness, or compliance validation.

- **Rank by impact × uncertainty.** One high-impact open area (say, who may see the data) beats two low-impact ones.
- **Don't know why they want it yet?** Ask that first, as one open question in their own terms, with no options attached: options steer, and their own words carry intent your options can't.
- **Writing a spec?** Scan [coverage.md](coverage.md) for gaps before you ask.

## The design tree, in rounds

<!-- From mattpocock/skills `grilling` (MIT, © 2026 Matt Pocock) -->
> Map this as a **design tree**: every decision branches into the decisions that hang off it.
>
> Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the user's answers before the next round.
>
> Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.
>
> The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed.

A clear request may have an empty frontier from the start: then don't ask, write your understanding back.

## Format a round

Word each question so "yes" accepts your recommended answer. Add one plain sentence on why it matters (what the answer changes). Offer choices where you can: 2–5 distinct options, recommended first. Use the human-question tool if there is one (Claude Code: `AskUserQuestion`, recommended option marked `(Recommended)`).

```
❓ **Q1 – <title>**: <question, with the choices if there are any>
Why it matters: <what the answer changes>

➡️ <your recommended answer, and why>

---

❓ **Q2 – <title>**: …
```

## After the answers

- **Write each answer into the artifact,** in the section it changes. If it contradicts something written earlier, replace that text; leave nothing contradictory behind. (A spec can keep a `## Clarifications` list: `- Q: <question> → A: <answer>`.)
- **Write your understanding back** before a long piece of work: the outcome, constraints, what's in and out of scope. Only what they said goes in as theirs; anything you filled in is your proposal, with your reason.

<!-- From obra/superpowers `brainstorming` § Red Flags (MIT, © 2025 Jesse Vincent) -->
| Thought | Reality |
|---|---|
| "I'll fill in sensible defaults" | Good. Say them out loud. A default they never heard is one they couldn't reject. |
| "They said 'sounds good' to the idea" | Approval covers what you showed them. A design doc you haven't written isn't approved. |
| "I should explain the process first" | Ask your question. The process shows itself. |

## When a rule or answer is missing

- If a step needs a project rule the project doesn't state, ask and **stop that piece of work.** Don't fill the gap with a common convention, even when told to keep moving. Carry on with work that doesn't need it.
- When an orchestrator runs you and says not to ask, don't: end `BLOCKED` with the question, so it reaches the human.
- A question nobody is asked stays open forever. Every blocker names its question and who must answer it.

Project rules win: when the project's own rules say something more specific, follow them.
