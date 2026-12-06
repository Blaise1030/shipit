---
name: decide
description: >
  Use whenever you choose between options, claim something passes, works or is fixed, or debug a failure: evidence before claims (only what you ran or read this session), 2–3 ranked options with a recommendation, root cause before a fix, one hypothesis at a time. shipkit and buildkit assume it throughout.
---

# Decide

**Choose and claim from evidence.** A decision you can't point to evidence for is a guess; a claim you didn't check is a hope.

## Evidence before claims

- **Never say something passes, works or is fixed unless you ran it in this session and read its output.** Run the whole command, read the output and the exit code, count the failures, then report what it showed: "34/34 pass", or the failures by name.
- Output from before your last change doesn't count. Neither does a subagent's report that something passed: check it yourself.
- No "should pass", "looks fine", "probably". If you didn't run it, say it wasn't run.
- A manual check leaves no record. A test, a command's output or a `path:line` is evidence.

## Choosing

- **Lay out 2–3 real options** with their trade-offs, recommended one first, with the reason. Cut anything the goal doesn't need: the simplest option that meets it wins.
- **Never invent** a step, a dependency, a convention or a requirement. Each one comes from the spec, the code, the project's rules or the human. Mark what you can't confirm (`⚠️ confirm <owner>`).
- **Respect decisions already made.** Don't reopen what the human settled; if new evidence contradicts it, show the evidence and ask.

## When something is wrong

- **Root cause before a fix.** Reproduce it, read the whole error, trace the bad value back to its source, compare with similar code that works.
- **One hypothesis at a time:** "X fails because Y", tested with the smallest change. Wrong? Form a new one; don't stack fixes.
- **After 3 failed fixes, stop:** the design is probably wrong. Say so and ask the human.

## Calibrate

Say how sure you are when it matters, and what would change your mind. Confident and wrong costs more than unsure and right.

Built on: obra/superpowers `verification-before-completion` and `systematic-debugging`; Agans, *Debugging: The 9 Indispensable Rules*; ADRs (Nygard).

Project rules win: when the project's own rules say something more specific, follow them.
