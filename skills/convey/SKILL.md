---
name: convey
description: >
  Use whenever you write for a human: gates, specs, plans, PR bodies, review summaries, status reports, demo captions, chat. Plain language per ISO 24495-1 (relevant, findable, understandable, usable), and the right visual for the idea: diagram, chart, table, screenshot or video, so a tired human can approve without rubber-stamping. Also when output is a wall of text, buries the behaviour change, or reprints a full artifact. shipit, buildit and showit assume it throughout.
---

# Convey

**Make the human's decision easy.** Dense walls of text cause review fatigue and rubber-stamping. Write as if the reader saw none of the working thread, and do the cognitive prep before they see it.

Organised by the four governing principles of plain language in ISO 24495-1: the reader gets what they need, finds it, understands it, and can use it.

## 1. Relevant: give the reader what they need

- **Name the reader and their purpose before you write.** The person approving at a gate needs the decision and the risk. A PR reviewer needs the behaviour change and the evidence. A future maintainer needs the why. Write for that one reader.
- **Lead with what they must decide or know:** the behaviour change, the recommendation, the one question. Context after.
- **Cut what doesn't serve that purpose.** Process narration, how you got there and things that went as expected stay out.

<!-- From obra/superpowers `brainstorming` § The Conversation and § Your First Message (MIT, © 2025 Jesse Vincent) -->
> Be clear and concise. Lead with what matters. Avoid jargon. When you report what you found, give them the most important findings and offer the rest.

- **Keep it short enough to read in one pass** for a message that confirms a request: echo it back in your own words (what they want, who it's for, why, as far as they've said) so they can see whether you've got its shape, add what you found that bears on it, and say plainly if you found a constraint, a conflict or a cheaper path they may not have considered. End with one line inviting corrections.

## 2. Findable: let them find it fast

- **Progressive disclosure.** Full detail lives in the artifact on disk (spec, plan, PR). In chat, give a short brief a tired reviewer can act on, and point to the rest. Never paste a whole artifact into chat.
- **On revisions, show the delta,** not a reprint.
- **Make the change stand out** from the context around it: a heading, a before/after, a table row. The reader shouldn't have to hunt for what's new.
- **Artifacts over narrative.** When a picture, a table or a shape carries the idea faster than paragraphs, use it (see **Show it** below).

## 3. Understandable: make it easy to read

- **Plain words, their words.** Use plain language, pitched just a little above where the reader is. Match their vocabulary; never use process jargon, and never quote a skill at them. Define a term the first time, or don't use it. Name things the way the product and the code already do, and keep the same name throughout.
- **Short sentences, active voice,** one idea each.
- **Separate what you know from what you assumed.** Mark assumptions and anything not run.

## Show it: pick the visual that fits

A reviewer understands a flow, a layout change or a trend faster from a picture than from prose.

<!-- From obra/superpowers `brainstorming` § Visual Companion and § Play It Back (MIT, © 2025 Jesse Vincent) -->
> **Per question, ask: would they understand this better by seeing it?** Mockups, layouts, diagrams, and side-by-side designs go in the browser. Requirements, scope, tradeoffs, and conceptual choices stay in text. A question about a UI topic isn't automatically a visual question.

When you describe something they'll look at (a page, a screen, a schedule, a printout), put a text sketch next to the description. Pick the visual by what you're showing:

| Showing | Use | How |
|---|---|---|
| A flow, a sequence, states, architecture, dependencies between slices | **Diagram** | Mermaid or ASCII in the markdown, so it lives in the artifact and diffs like text |
| A comparison, a trend, numbers over time (eval scores, performance, coverage) | **Chart** | Rendered from the real data; the numbers it's drawn from sit beside it |
| Options against criteria, a status list, a before/after of values | **Table** | Markdown |
| An API, a payload, a schema, a contract | **Code shape** | Real types or JSON, marked new or changed |
| What a screen looks like now, or before and after | **Screenshot** | Cropped to the part that changed, with the change marked |
| How an interaction behaves: clicks, transitions, timing | **Video or GIF** | Recorded with `showit`: short, captioned, one flow per clip |

- **One point per visual,** with a caption saying what to look at ("the pinned note now sits above the list").
- **Real, not illustrative.** A screenshot of the actual build, a chart of actual data. A mock-up is labelled as one.
- **Next to the claim it supports,** not in an appendix. Saved where the project keeps demos and assets, and linked from the artifact.
- **Text still stands alone.** Every visual gets alt text or a one-line summary, so a reader who can't see it, or skims, still gets the point.
- **No decoration.** If the visual doesn't make the decision easier, leave it out.

## 4. Usable: make it easy to act on

- **One question per gate,** worded so a one-word reply answers it, and end the turn. Never approve on the human's behalf.
- **Say what happens next** in one line: what finished, what runs on continue, what's waiting on them.
- **Check it with a fresh reader.** Gate-bound artifacts get a fresh-eyes review (`comprehension`) before the human sees them. A "too dense to review" finding is a Fix, never an escalation: compress, then send.

Project templates and required pasted evidence win when they conflict: put the evidence where the rules say, and keep the narrative around it short.

Sources: ISO 24495-1:2023 *Plain language — Part 1: Governing principles and guidelines* (its findable and understandable principles cover information design: headings, lists, tables and graphics); ISO 9241-112 *Principles for the presentation of information* (detectability and discriminability: make the change stand out).

Also built on: BLUF and the Minto pyramid; NN/g progressive disclosure; Tufte on data graphics (show the data, no chartjunk). Quoted passages: see the source comment above each.
