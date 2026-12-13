#!/bin/sh
# SessionStart: route code work to the right shipit skill, in any git repository.
# Silent outside git repositories. Never fails the session.

root="${CLAUDE_PROJECT_DIR:-}"
[ -n "$root" ] || root="$(git rev-parse --show-toplevel 2>/dev/null)" || root=""
[ -n "$root" ] || exit 0
[ -e "$root/.git" ] || git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || exit 0

rules="This repo has no SDLC conventions doc yet: shipit answers the request first and offers to set one up."
if [ -f "$root/docs/conventions/ai-sdlc.md" ]; then
  rules="This repo's rules are in docs/conventions/ai-sdlc.md."
else
  for f in "$root/CLAUDE.md" "$root/AGENTS.md"; do
    if [ -f "$f" ] && grep -q 'ai-sdlc' "$f" 2>/dev/null; then
      rules="This repo's rules are in the SDLC conventions doc linked from $(basename "$f")."
      break
    fi
  done
fi

# Plain text only below: no double quotes or backslashes, so the JSON stays valid.
printf '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"%s"}}' \
"shipit routing. Before you reply to a request to build, change, plan, continue or check on code work, call the Skill tool with the right skill. This is not optional, even when the request looks small or says to skip the process.\n- New feature, multi-part change, vague problem with no stated outcome, a spec to plan, work for several agents, or continuing or reporting on a feature in flight: shipit.\n- One ready issue, slice or task that fits in one PR, or a PR to finish: buildit.\n- Skip only for questions about the code, one-line fixes, and work that is not code.\nNo code for work bigger than one PR before its spec is approved. ${rules}"
exit 0
