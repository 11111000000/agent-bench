# The adapter contract

Every agent — Yeah, Codex, Pi — is one shell script in this directory.  The
runner gives all of them the same environment and judges all of them with the
same task checks; no adapter runs in-process inside the runner, because a
runner that belongs to one participant is not a neutral stand.

## The environment of a run

| Variable | Meaning |
|---|---|
| `AGENT_BENCH_WORKSPACE` | the fresh task workspace; it is also the cwd of the adapter |
| `AGENT_BENCH_PROMPT_FILE` | the file with the exact prompt (`%workspace%` already substituted) |
| `AGENT_BENCH_ARTIFACTS` | the directory for the adapter's own evidence |
| `AGENT_BENCH_MODEL` | the logical model label of a same-model run (empty for the default) |
| `AGENT_BENCH_TASK_ID` | the id of the task |
| `AGENT_BENCH_TIMEOUT` | the turn limit in seconds |

The adapter may also read the credentials of its agent from the environment
(`YEAH_TEST_KEY`, `MINIMAX_API_KEY`, whatever the CLI needs) — the runner
passes the environment through.

## The exit codes of an adapter

| Code | Meaning |
|---|---|
| 0 | the agent ran and finished, whatever it answered |
| 3 | the harness is not available (binary, library or credentials missing) |
| 4 | the provider failed; the agent was never measured |
| other | the harness crashed; the run is an `error`, not a `failed` |

## The optional outputs of an adapter

An adapter may write `adapter.json` into `$AGENT_BENCH_ARTIFACTS`:

```json
{
  "agent": "codex",
  "model": "glm-5.3-flash",
  "session_path": "/…/transcript.jsonl",
  "provider_error": "rate limit",
  "usage": {"input_tokens": 1200, "output_tokens": 300,
             "tool_calls": 6, "model_requests": 4}
}
```

Every key is optional; `usage` that the adapter cannot extract honestly stays
absent, and the record says `null`, never `0`.

## The per-agent extras

- `codex.sh` reads `AGENT_BENCH_CODEX_PROVIDER` — the `model_provider` of
  `~/.codex/config.toml` that the logical model lives behind.
- `pi.sh` reads `AGENT_BENCH_PI_PROVIDER` — the provider prefix of a model
  pattern, for example `minimax_coding_plan/MiniMax-M3.1-Flash`.
- `yeah.sh` reads `YEAH_LIB` (default `~/Projects/yeah/lib`) and `GPTEL_PATH`
  (default: the newest `gptel-*` under `~/.emacs.d/elpa`).
