# Debugging: root cause before a fix

<!-- From obra/superpowers `systematic-debugging` (MIT, © 2025 Jesse Vincent) -->
```
NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST
```

Use it for any test failure, bug, unexpected behaviour, performance problem or build failure. **Especially** under time pressure, when "just one quick fix" seems obvious, or when a fix already didn't work. Simple bugs have root causes too.

**Redact secrets** in every command, output and artifact you show: write `<REDACTED>`.

## 1. Build a feedback loop

<!-- From mattpocock/skills `diagnosing-bugs` § Phase 1 (MIT, © 2026 Matt Pocock) -->
> **This is the skill.** Everything else is mechanical. If you have a **tight** pass/fail signal for the bug (one that goes red on _this_ bug), you will find the cause; bisection, hypothesis-testing, and instrumentation all just consume it. If you don't have one, no amount of staring at code will save you.

Ways to build one, roughly in this order: a failing test at whatever seam reaches the bug; a curl or HTTP script against a running dev server; a CLI run with a fixture input, diffed against a known-good output; a headless browser script asserting on DOM, console or network; replaying a captured request or event log; a throwaway harness around one function; a property or fuzz loop for "sometimes wrong"; a bisection harness for "worked at X, broken at Y" (`git bisect run`); a differential loop, old version against new.

**Tighten it:** faster (narrow the scope), sharper (assert on the exact symptom, not "didn't crash"), deterministic (pin time, seed randomness, isolate the filesystem). For a flaky bug, the goal is a higher reproduction rate: loop it, add stress, until it fails often enough to debug.

**Done when** you can name one command, already run, that drives the real code path, asserts the user's exact symptom, gives the same verdict every run, and takes seconds. Can't build one? Stop, say what you tried, and ask for access, a captured artifact, or permission to add temporary instrumentation. Don't hypothesise without a loop.

## 2. Reproduce, read, minimise

<!-- From obra/superpowers `systematic-debugging` § Phase 1–2 (MIT, © 2025 Jesse Vincent) -->
- **Read error messages carefully.** Don't skip past errors or warnings; read stack traces completely; note line numbers, file paths, error codes.
- **Check recent changes:** git diff, recent commits, new dependencies, config, environment.
- **Multi-component system** (CI → build → signing, API → service → database)? Before proposing fixes, log what enters and exits each component boundary, run once, and find **where** it breaks.
- **Trace data flow** back: where does the bad value originate, what called this with it? Fix at the source, not the symptom.
- **Compare with working code:** find similar code that works; list every difference, however small. Don't assume "that can't matter".
- **Minimise:** cut inputs, callers, config and steps one at a time, re-running the loop after each cut, until every remaining element is load-bearing.

## 3. Hypothesise and test

<!-- From mattpocock/skills `diagnosing-bugs` § Phase 3–4 (MIT, © 2026 Matt Pocock) -->
> Generate **3–5 ranked hypotheses** before testing any of them. Single-hypothesis generation anchors on the first plausible idea.
>
> Each hypothesis must be **falsifiable**: state the prediction it makes.
>
> Format: "If <X> is the cause, then <changing Y> will make the bug disappear / <changing Z> will make it worse."

Show the ranked list to the human if they're around: they often know something that re-ranks it. Then test **one hypothesis at a time,** with the smallest change, one variable at a time. Wrong? Take the next one; don't stack fixes. Tag every temporary debug log with a unique prefix (`[DEBUG-a4f2]`) so cleanup is one grep. For performance, measure a baseline first; fix second.

When you don't know, say "I don't understand X". Don't pretend.

## 4. Fix with a regression test

Write a failing test that reproduces the bug first, at a seam that exercises the real bug pattern. Then **one** fix for the root cause: no "while I'm here" changes. Then verify (the `decide` skill: evidence before claims). If no correct seam exists for a test, that's a finding: say so.

## 3 failed fixes: question the design

<!-- From obra/superpowers `systematic-debugging` § Phase 4.5 (MIT, © 2025 Jesse Vincent) -->
If each fix reveals new shared state, coupling or a problem in a different place, or needs "massive refactoring", the design is probably wrong. **Don't attempt fix #4.** Stop and discuss with the human: is this pattern fundamentally sound, or are we sticking with it through inertia?

## Red flags: stop and go back to step 1

"Quick fix for now, investigate later" · "Just try changing X and see" · several changes at once · "Skip the test, I'll verify manually" · "It's probably X" · "I don't fully understand but this might work" · listing fixes before tracing the data · "one more fix attempt" after two.
