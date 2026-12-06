# Convey

**Make the human's decision easy.** Dense walls of text cause review fatigue and rubber-stamping. Write as if the reader saw none of the working thread, and do the cognitive prep before they see it.

Organised by the four governing principles of plain language in ISO 24495-1: the reader gets what they need, finds it, understands it, and can use it.

## 1. Relevant: give the reader what they need

- **Name the reader and their purpose before you write.** The person approving at a gate needs the decision and the risk. A PR reviewer needs the behaviour change and the evidence. A future maintainer needs the why. Write for that one reader.
- **Lead with what they must decide or know:** the behaviour change, the recommendation, the one question. Context after.
- **Cut what doesn't serve that purpose.** Process narration, how you got there and things that went as expected stay out.

## 2. Findable: let them find it fast

- **Progressive disclosure.** Full detail lives in the artifact on disk (spec, plan, PR). In chat, give a short brief a tired reviewer can act on, and point to the rest. Never paste a whole artifact into chat.
- **On revisions, show the delta,** not a reprint.
- **Make the change stand out** from the context around it: a heading, a before/after, a table row. The reader shouldn't have to hunt for what's new.
- **Artifacts over narrative.** Tables, checklists, diagrams, or type and JSON shapes when they carry the idea faster than paragraphs.

## 3. Understandable: make it easy to read

- **Plain words.** Define a term the first time, or don't use it. Name things the way the product and the code already do, and keep the same name throughout.
- **Short sentences, active voice,** one idea each.
- **Separate what you know from what you assumed.** Mark assumptions and anything not run.

## 4. Usable: make it easy to act on

- **One question per gate,** worded so a one-word reply answers it, and end the turn. Never approve on the human's behalf.
- **Say what happens next** in one line: what finished, what runs on continue, what's waiting on them.
- **Check it with a fresh reader.** Gate-bound artifacts get a fresh-eyes review (`comprehension`) before the human sees them. A "too dense to review" finding is a Fix, never an escalation: compress, then send.

Project templates and required pasted evidence win when they conflict: put the evidence where the rules say, and keep the narrative around it short.

Sources: ISO 24495-1:2023 *Plain language — Part 1: Governing principles and guidelines*; ISO 9241-112 *Principles for the presentation of information* (detectability and discriminability: make the change stand out).
