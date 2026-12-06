---
name: ask
description: >
  Use whenever you need something from the human: questions, clarifications, open decisions, a missing project rule. Ask only real decisions, numbered, each with a recommended answer, in rounds; write your understanding back before long work; ask and stop when a rule is missing. shipkit, buildkit and demokit assume it throughout.
---

# Ask

**Ask only what the human must decide, and make each answer cheap.** Research first (the `research` skill): anything you could look up isn't a question.

## Which questions

- **Decisions, not facts.** Product intent, scope, trade-offs, priorities, owner calls. Never a fact the code, docs or tools answer.
- **Only real decisions.** Pick sensible defaults for the rest and write them into the artifact as assumptions. Open questions are for judgement calls, not for unloading uncertainty.
- **Questions form a tree:** each decision opens the ones that depend on it. Each round, ask every question whose prerequisites are settled; one that depends on a still-open answer waits.
- **Stop when nothing is silently assumed.** A clear request may need no questions: write your understanding back instead.

## How to ask

- **Number each question and give your recommended answer**, worded so "yes" accepts it, with a short reason. Offer choices where you can.
- **All of a round in one message.** Use the human-question tool if there is one (Claude Code: `AskUserQuestion`, recommended option first, marked `(Recommended)`).
- **Write your understanding back** before a long piece of work: the outcome, constraints, what's in and out of scope, and which parts the human said versus what you assumed. Confirm before you generate a long draft on a shaky scope.

```
❓ **Q1 – <title>**: <question, with the choices if there are any>

➡️ <your recommended answer, and why>
```

## When a rule or answer is missing

- If a step needs a project rule the project doesn't state, ask and **stop that piece of work.** Don't fill the gap with a common convention, even when told to keep moving. Carry on with work that doesn't need it.
- When an orchestrator runs you and says not to ask, don't: end `BLOCKED` with the question, so it reaches the human.
- A question nobody is asked stays open forever. Every blocker names its question and who must answer it.

Built on: mattpocock/skills `grilling` (questions by frontier, each with a recommended answer); github/spec-kit `/clarify`.

Project rules win: when the project's own rules say something more specific, follow them.
