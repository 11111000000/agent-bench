#!/usr/bin/env bash
# pi.sh — Pi through the neutral adapter contract.
set -euo pipefail

command -v pi >/dev/null 2>&1 || exit 3

model="${AGENT_BENCH_MODEL:-}"
if [ -n "$model" ] && [[ "$model" != */* ]] && [ -n "${AGENT_BENCH_PI_PROVIDER:-}" ]; then
  model="${AGENT_BENCH_PI_PROVIDER}/${model}"
fi

args=(--print --mode text --session-dir "$AGENT_BENCH_ARTIFACTS/pi-sessions")
if [ -n "$model" ]; then
  args+=(--model "$model")
fi

printf '{"agent":"pi","model":"%s"}\n' \
  "${model:-default}" > "$AGENT_BENCH_ARTIFACTS/adapter.json"

exec pi "${args[@]}" "$(cat "$AGENT_BENCH_PROMPT_FILE")"
