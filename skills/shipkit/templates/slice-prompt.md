# Slice prompt

Fill every `<…>` and dispatch one agent per slice in an isolated workspace. The integration lines come from the project's rules, copied word for word.

```
You are building one slice of <feature>, end to end, as one PR.

## Slice
<slice section from the plan, verbatim>

Tracker: <id>   Spec: <path>   Plan: <path>
Repo: <name, from the item's repo label; omit with one repo>   Workspace: <path to the isolated checkout>
Branch: <name>   Base: <base>   PR target: <target>
Models: build <haiku|sonnet|opus|fable|session> · review <haiku|sonnet|opus|fable|session>

## How
Run the `buildkit` skill on this slice (/buildkit <id>, plus `--build-model`/`--review-model` for each model above that isn't `session`), exactly as written.
You were called by an orchestrator: stop at its merge gate, don't merge, don't ask the human.
Project rules: <path to this repo's SDLC conventions doc>. They win over any skill.
Approach: <the shapes from the spec's Approach section that this slice builds or uses, verbatim>. Build against them; don't change them.

## Done and report
Meet every item of buildkit's Done list, with evidence.
End with exactly one line from buildkit's Report section: DONE or BLOCKED.
When Cost recording is on (default when unset), DONE must include `cost $<total|unknown>` so the parent can sum slice spend. When it is off, omit the cost field.
```
