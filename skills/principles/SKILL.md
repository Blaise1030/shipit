---
name: principles
description: >
  How to work, in any phase and any repo: research for context before asking, ask
  only real decisions with a recommended answer, decide and claim from evidence,
  get fresh-eyes review and triage findings, and write so a tired human can approve
  without rubber-stamping. Use whenever you explore code, question the human,
  choose between options, report a result, request or receive a review, or present
  anything at a gate, in a PR or in chat. shipkit and buildkit assume these
  throughout; /shipkit init writes the short form into CLAUDE.md or AGENTS.md.
---

# Principles

Five habits a good engineer uses at every step, from the first question to the release. Phases don't call them out: they're how every step is done. Each one has a file with the detail; read it the first time the habit applies in a session.

| Principle | In one line | Detail |
|---|---|---|
| **Research** | Get the context yourself before you ask or act: code, docs, history, tracker, tools | [research.md](research.md) |
| **Ask** | Ask only what the human must decide, numbered, each with your recommended answer | [ask.md](ask.md) |
| **Decide** | Choose and claim from evidence you ran or read, not from memory or "should" | [decide.md](decide.md) |
| **Review** | Hand your work to fresh eyes before a human sees it; treat findings as claims to verify | [review.md](review.md) |
| **Convey** | Make the decision easy: lead with the change, keep detail on disk, show deltas | [convey.md](convey.md) |

They run in this order inside any step: research → ask what's left → decide → review → convey.

## Where they live in a repo

`/shipkit init` writes this block into the root agent instructions (`AGENTS.md` or `CLAUDE.md`), so the habits hold even when no skill is loaded:

```markdown
## How to work

- **Research first.** Find facts in the code, docs, history and tools yourself. Never ask a human what you can look up.
- **Ask only for decisions.** Number each question and give your recommended answer, so "yes" accepts it. Ask everything answerable now in one round.
- **Decide from evidence.** Claim only what you ran or read in this session. Rank options with a recommendation and a reason.
- **Get fresh eyes.** Before a human sees your work, a reviewer without your context reads it. Findings are claims to verify, not orders.
- **Make it easy to approve.** Lead with the decision and the behaviour change. Detail stays on disk; on revisions, show the delta.
```

## Project rules win

When the project's own rules (PR template, required pasted output, review process) say something more specific, follow them. These principles shape how you meet those rules; they never override them.

## Built on

| Principle | Draws on |
|---|---|
| Research, Ask | mattpocock/skills `grilling` (facts are yours, decisions are theirs; questions asked by frontier, each with a recommended answer); obra/superpowers `brainstorming` ("look before you ask"); github/spec-kit `/clarify` |
| Decide | obra/superpowers `verification-before-completion` and `systematic-debugging`; Agans, *Debugging: The 9 Indispensable Rules*; ADRs (Nygard) |
| Review | Google's Elephant-Goldfish Model; obra/superpowers `requesting-code-review` and `receiving-code-review`; Google eng-practices on handling review comments |
| Convey | ISO 24495-1:2023 plain language (relevant, findable, understandable, usable); ISO 9241-112 presentation of information; BLUF and the Minto pyramid; NN/g progressive disclosure |
