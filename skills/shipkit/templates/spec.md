# <Feature name>

- Status: draft | approved (<date>)
- Tracker: <id> (if any)
- Areas: <directories or modules touched>
- Repos: <repos touched>                         # only with more than one repo
- Cost: $<usd | unknown> · model <model> · review <model> · generated <YYYY-MM-DD>
  <!-- Generation cost for this file (writing + fresh-eyes). Prefer host-reported session spend; else the session UI; else unknown. Never invent a number. -->

## Problem
<!-- skill: research. Ground this in what the code, tracker and history show; cite what you found -->

<Who has the problem, and what it costs them today.>

## Flows

### F1: <name>
`<actor> does <X> → sees <Y>`

Acceptance criteria:   <!-- each one singular, unambiguous and verifiable (ISO/IEC/IEEE 29148) -->
- F1.1: Given <state>, when <action>, then <observable result>.
- F1.2: …

### F2: <name>
…

## Approach
<!-- skill: decide § Choosing between options. The chosen approach first, then each rejected one with its reason -->
<!-- skill: convey § Show it. Every shape this adds or changes as a code shape; a diagram only if the parts interact in a way prose makes hard to follow -->

<The chosen approach in 2–4 sentences. Rejected: <option> (<why>).>

<Each data model, function or endpoint signature, or event this adds or changes, as real code, marked (NEW) or (CHANGED). With more than one repo, name the owning repo of each shape that crosses repos.>

## Out of scope

- …

## Open questions
<!-- skill: ask § Format a round. Only decisions the human must make, each with your recommended answer -->

- …

## Release notes

<One or two sentences for release announcements, in user terms.>
