#!/usr/bin/env bash
# codex.sh — Codex CLI through the neutral adapter contract.
set -euo pipefail

command -v codex >/dev/null 2>&1 || exit 3

model_args=()
if [ -n "${AGENT_BENCH_MODEL:-}" ]; then
  model_args+=(-m "$AGENT_BENCH_MODEL")
  if [ -n "${AGENT_BENCH_CODEX_PROVIDER:-}" ]; then
    model_args+=(-c "model_provider=\"${AGENT_BENCH_CODEX_PROVIDER}\"")
  fi
fi

model_label="${AGENT_BENCH_MODEL:-default}"
printf '{"agent":"codex","model":"%s"}\n' \
  "${model_label//\"/\\\"}" > "$AGENT_BENCH_ARTIFACTS/adapter.json"

exec codex exec \
  --cd "$AGENT_BENCH_WORKSPACE" \
  --sandbox workspace-write \
  --skip-git-repo-check \
  --color never \
  --json \
  --output-last-message "$AGENT_BENCH_ARTIFACTS/last-message.txt" \
  ${model_args+"${model_args[@]}"} \
  "$(cat "$AGENT_BENCH_PROMPT_FILE")"
