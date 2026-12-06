---
name: decide
description: >
  Use whenever you choose between options, are about to claim something passes, works, is fixed or is done, delegate and get a report back, or hit a bug, test failure or unexpected behaviour. Evidence before claims (only what you ran this session), 2–3 ranked options with a recommendation, a feedback loop and root cause before any fix. shipkit and buildkit assume it throughout.
---

# Decide

**Choose and claim from evidence.** A decision you can't point to evidence for is a guess; a claim you didn't check is a hope.

## Evidence before claims

<!-- From obra/superpowers `verification-before-completion` (MIT, © 2025 Jesse Vincent) -->
```
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE
```

If you haven't run the verification command in this message, you cannot claim it passes.

```
BEFORE claiming any status or expressing satisfaction:

1. IDENTIFY: What command proves this claim?
2. RUN: Execute the FULL command (fresh, complete)
3. READ: Full output, check exit code, count failures
4. VERIFY: Does output confirm the claim?
   - If NO: State actual status with evidence
   - If YES: State claim WITH evidence
5. ONLY THEN: Make the claim
```

| Claim | Requires | Not sufficient |
|---|---|---|
| Tests pass | Test command output: 0 failures | Previous run, "should pass" |
| Linter clean | Linter output: 0 errors | Partial check, extrapolation |
| Build succeeds | Build command: exit 0 | Linter passing, logs look good |
| Bug fixed | Test original symptom: passes | Code changed, assumed fixed |
| Regression test works | Red-green cycle verified | Test passes once |
| Agent completed | VCS diff shows changes | Agent reports "success" |
| Requirements met | Line-by-line checklist | Tests passing |

**Red flags, stop:** "should", "probably", "seems to"; satisfaction before verification ("Great!", "Done!"); about to commit, push or open a PR without verification; trusting an agent's success report; relying on a partial check; "just this once".

| Excuse | Reality |
|---|---|
| "Should work now" | Run the verification |
| "I'm confident" | Confidence ≠ evidence |
| "Agent said success" | Verify independently: check the diff, run the check |
| "Partial check is enough" | Partial proves nothing |
| "Different words, so the rule doesn't apply" | Spirit over letter |

Report what the output showed ("34/34 pass", or the failures by name). If you didn't run it, say it wasn't run.

## Choosing between options

- **Lay out 2–3 real options,** each with what it trades off, recommended one first, with the reason. The simplest option that meets the goal wins; cut anything the goal doesn't need.
- **Record the decision where it'll be read:** the options considered, the decision, its consequences (the shape of an architecture decision record). In a spec or plan, a line each is enough.
- **Never invent** a step, a dependency, a convention or a requirement. Each one comes from the spec, the code, the project's rules or the human. Mark what you can't confirm (`⚠️ confirm <owner>`).
- **Respect decisions already made.** Don't reopen what the human settled; if new evidence contradicts it, show the evidence and ask.
- **Say how sure you are** when it matters, and what would change your mind.

## When something is wrong

**No fix without root cause.** Read [debugging.md](debugging.md) the first time a bug, test failure, build error or unexpected behaviour comes up: build a feedback loop that goes red on this bug, reproduce and minimise, rank hypotheses, test one at a time, fix with a regression test. After 3 failed fixes, stop and question the design with the human.

Project rules win: when the project's own rules say something more specific, follow them.
