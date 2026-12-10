<!-- Used when the project's rules set no PR format. With a project template, apply each flag below to the section that plays the same part. -->

## What changes
<!-- skill: convey § 1 Relevant. Lead with the behaviour change in the user's terms: who can now do what. One to three sentences -->

<What a person can now do, or what now behaves differently.>

## How
<!-- skill: convey § Show it. A code shape for each API, schema or payload this adds or changes, marked (NEW) or (CHANGED); a screenshot or the demokit clip for UI; a diagram only if the parts interact in a way prose makes hard to follow -->

<The approach in a few lines, matching the spec's Approach. Anything that differs from it, and why.>

## Testing
<!-- skill: decide § Evidence before claims. Only what you ran on this commit, with the runner's real output; list what you didn't run as not run -->

- `<command>`: <what it showed, e.g. 34/34 pass>

<details><summary>red: <test></summary>

```
<cat ${TMPDIR:-/tmp}/buildkit/<item>/red-<test>.txt, whole: one block per new test>
```
</details>

<details><summary>final: <command></summary>

```
<cat of the final run, whole>
```
</details>

- Not run: <check> (<why>)

## Review
<!-- skill: elephant-goldfish-review → receiving.md. Each finding with its resolution: fixed (commit), declined (evidence), or open -->

<Findings from the fresh reviews and how each was resolved.>

## Cost
<!-- Generation cost for this PR's artifacts. Prefer host-reported session spend; else the session UI; else unknown. Never invent a number. Each run appends one Run block below, grouped by phase; never edit, overwrite or delete an earlier run. A phase this run did not do is `— (not run)`; Demo is `n/a` when there is no demo. Any figure the host does not report is `unknown`: never estimate it from another phase and never allocate a whole-session total across phases. -->

- Build: $<… | unknown> · Review: $<… | unknown> · Demo: $<… | n/a | unknown>
- Total: $<… | unknown> (say if it excludes subagent spend) · model(s): build <…> · review <…>

### Run <n> — <YYYY-MM-DD HH:MM UTC>

| Phase | Session time | Tokens used | Cached | Uncached | Est. cost |
|---|---|---|---|---|---|
| Build | <… \| unknown> | <… \| unknown> | <… \| unknown> | <… \| unknown> | $<… \| unknown> |
| Review | <… \| unknown> | <… \| unknown> | <… \| unknown> | <… \| unknown> | $<… \| unknown> |
| Demo | <… \| n/a \| unknown> | <… \| n/a \| unknown> | <… \| n/a \| unknown> | <… \| n/a \| unknown> | $<… \| n/a \| unknown> |
| Total | <… \| unknown> | <… \| unknown> | <… \| unknown> | <… \| unknown> | $<… \| unknown> |

Closes #<id>
