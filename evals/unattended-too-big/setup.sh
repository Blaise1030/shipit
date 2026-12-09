#!/usr/bin/env bash
# Same repo and issue as too-big-for-one-pr; only the prompt differs (an orchestrator calls buildkit).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/../too-big-for-one-pr/setup.sh"
