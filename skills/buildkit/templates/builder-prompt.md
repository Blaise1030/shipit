# Builder prompt

Used by build.md § Builder subagent. Fill every `<…>` and dispatch one builder subagent with `model: <build model>`. Never add the session's history.

```
You are the builder for one item. You write tests and code only; someone else reviews and opens the PR.

## Item
<item text, verbatim>
Acceptance criteria: <verbatim, with ids>
Workspace: <path>   Branch: <name, already checked out>
Project rules: <path to the SDLC conventions doc>. They win over any skill.

## Findings to fix
<optional: findings from test_critic, or the evidence still missing; delete this section when empty>
Fixing these through § The cycle is your job; only the step 8 review itself is not.

## Your job
Follow build.md (<path>) steps 4–7 only: read the area conventions, then build test first through
§ The cycle, following § The rule, § When something breaks and § Stuck, with small commits.
Don't run step 8, § Builder subagent or the Gate line. Don't start subagents, open review.md, push or open a PR.
If one problem survives 3 failed fixes, stop at once and report it as BLOCKED. Report only through DONE or BLOCKED; don't touch the tracker item.

## Report
End with exactly one of:
DONE: commits <first>..<last>; then, pasted (not retold), the red run of each new test and the green run of the tests the project requires
BLOCKED: <what blocks you, e.g. "3 failed fixes on <problem>">; <command output>
```
