#!/usr/bin/env bash
# yeah.sh — Yeah through the neutral adapter contract.
#
# Yeah runs inside Emacs, but that is a property of the agent, not a
# privilege in the stand: the adapter is a shell script like every other
# adapter, and the runner judges its workspace with the same checks.
set -euo pipefail

command -v emacs >/dev/null 2>&1 || exit 3

YEAH_LIB="${YEAH_LIB:-$HOME/Projects/yeah/lib}"
if [ ! -d "$YEAH_LIB" ]; then
  echo "yeah.sh: YEAH_LIB is not a directory: $YEAH_LIB" >&2
  exit 3
fi

if [ -z "${GPTEL_PATH:-}" ]; then
  for candidate in "$HOME"/.emacs.d/elpa/gptel-*; do
    [ -d "$candidate" ] && GPTEL_PATH="$candidate"
  done
fi
if [ -z "${GPTEL_PATH:-}" ]; then
  echo "yeah.sh: gptel is not found; set GPTEL_PATH" >&2
  exit 3
fi

script_dir="$(cd "$(dirname "$0")" && pwd)"
exec emacs -Q --batch \
  -L "$GPTEL_PATH" \
  -L "$YEAH_LIB" \
  -l "$script_dir/yeah/one-task.el" \
  --eval '(agent-bench-yeah-run)'
