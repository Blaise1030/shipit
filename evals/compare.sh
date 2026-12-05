#!/usr/bin/env bash
# Runs this eval suite against other skill packs, so shipit can be compared with them
# on the same cases and graders.
# Each pack's repo is evaluated as its own plugin (skills and hooks), with a copy of these
# cases in <repo>/evals-shipit/, and with a no-plugin baseline arm.
#
# Usage: evals/compare.sh [pack...]     packs: shipit superpowers mattpocock (default: all)
# Env:   RUNS (default 1), MODEL (default sonnet), JUDGE (default sonnet), CAP (USD per pack, default 20),
#        J (concurrency, default 4), EVAL_ARGS (extra flags, e.g. EVAL_ARGS="--tag v2")
#
# Graders are outcome-based (vertical slices, test-first, stops at the gate, small PRs),
# so they don't depend on shipkit's file formats. The `*-fired` graders are with-only
# indicators and never count toward a score.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="${WORK:-$ROOT/.eval-compare}"   # outside evals/, or its copies get loaded as cases
RUNS="${RUNS:-1}" MODEL="${MODEL:-sonnet}" JUDGE="${JUDGE:-sonnet}" CAP="${CAP:-20}" J="${J:-4}"
EVAL_ARGS="${EVAL_ARGS:-}"   # extra flags for claude plugin eval, e.g. "--tag v2"
if [[ $# -gt 0 ]]; then PACKS=("$@"); else PACKS=(shipit superpowers mattpocock); fi

repo_url() {
  case "$1" in
    superpowers) echo "https://github.com/obra/superpowers" ;;
    mattpocock) echo "https://github.com/mattpocock/skills" ;;
    *) echo "unknown pack: $1" >&2; exit 1 ;;
  esac
}

mkdir -p "$WORK"

for pack in "${PACKS[@]}"; do
  if [[ "$pack" == shipit ]]; then
    target="$ROOT"
  else
    src="$WORK/src/$pack"
    [[ -d "$src/.git" ]] || git clone -q --depth 1 "$(repo_url "$pack")" "$src"
    echo "== $pack @ $(git -C "$src" rev-parse --short HEAD): $(find "$src" -name SKILL.md -not -path '*/.git/*' | wc -l | tr -d ' ') skills"
    # Evaluate the pack as its own plugin (hooks included), with these cases dropped in.
    rsync -a --delete --exclude results --exclude compare.sh "$ROOT/evals/" "$src/evals-shipit/"
    target="$src"
  fi
  echo "== evaluating $pack"
  # Only shipit runs the no-plugin baseline arm; the baseline is the same for every pack.
  evdir=(); [[ "$pack" == shipit ]] || evdir=(--eval-dir evals-shipit --ablation none)
  claude plugin eval "$target" ${evdir[@]+"${evdir[@]}"} --runs "$RUNS" --model "$MODEL" --scaffold \
    --allow-tools Bash Write Edit --trust-plugin --no-publish -j "$J" \
    --max-cost-usd "$CAP" --threshold 0 --judge-model "$JUDGE" \
    ${EVAL_ARGS:+$EVAL_ARGS} \
    --json "$WORK/$pack.json" || true
done

python3 - "$WORK" "${PACKS[@]}" <<'EOF'
import json, sys, os
work, packs = sys.argv[1], sys.argv[2:]
rows = {}
for p in packs:
    f = os.path.join(work, f"{p}.json")
    if not os.path.exists(f): continue
    for c in json.load(open(f))["cases"]:
        a = c["aggregates"]
        rows.setdefault(c["name"], {})[p] = (a.get("score"), a.get("scoreWithout"))
print("\ncase".ljust(34) + "".join(p.ljust(14) for p in packs) + "no-plugin")
for case, r in rows.items():
    base = r.get("shipit", (None, None))[1]
    fmt = lambda x: "-" if x is None else f"{x:.2f}"
    print(case.ljust(33) + "".join(fmt(r.get(p, (None,))[0]).ljust(14) for p in packs) + fmt(base))
EOF
