#!/bin/sh
# SessionStart: in a repo that runs the shipit SDLC, route work to the right skill.
# Prints nothing and exits 0 in any other repo. Never fails the session.

root="${CLAUDE_PROJECT_DIR:-}"
[ -n "$root" ] || root="$(git rev-parse --show-toplevel 2>/dev/null)" || root=""
[ -n "$root" ] || root="$PWD"

found=""
if [ -f "$root/docs/conventions/ai-sdlc.md" ]; then
  found=1
else
  for f in "$root/CLAUDE.md" "$root/AGENTS.md"; do
    if [ -f "$f" ] && grep -q 'ai-sdlc' "$f" 2>/dev/null; then found=1; break; fi
  done
fi

[ -n "$found" ] || exit 0

printf '%s' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"This repo runs the shipit SDLC; its rules are in the SDLC conventions doc linked from CLAUDE.md or AGENTS.md.\nFeature work, or anything bigger than one PR: invoke the `shipkit` skill first (spec, then plan, then slices).\nOne ready issue or task that fits in one PR: invoke the `buildkit` skill.\nNo code before the spec is approved."}}'
exit 0
