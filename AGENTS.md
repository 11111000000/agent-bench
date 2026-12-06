# AGENTS.md — the rules of this repository

This is the comparison stand for agent harnesses (Yeah, Codex, Pi).  The
runner must stay neutral: no harness gets an in-process path, a shorter
timeout or a friendlier check.  If two sources disagree, report the
disagreement; never resolve it by making the results more optimistic.

## The binding rules

1. **The runner belongs to no participant.**  Every harness is an adapter
   under `adapters/`, driven by the same environment contract.  Never add
   an in-process fast path for one agent.
2. **The check decides.**  Never let the runner, an adapter or the site
   turn an outcome into a verdict.  No thresholds, no "winner" labels.
3. **Unknown is not pass.**  A run that was never measured is `blocked`,
   `error`, `timeout` or `not-available` — never `passed`, and never
   counted as a failure of the agent.
4. **A check that cannot fail is a comment.**  A new task must fail its
   check on an untouched workspace, and `./bin/agent-bench self-check` must
   stay green.
5. **No secrets in git.**  Provider keys live in the environment; results,
   transcripts and patches are reviewed before anything is published.
6. **No orphan processes.**  Every subprocess runs in its own process group
   and is stopped by the runner; a server that outlives its measurement is
   a bug.
7. **Keep the tracks separate.**  Emacs tasks and general tasks are
   reported per track; never merge them into one score.
8. **Absence is null.**  A metric an adapter cannot extract is `null`, not
   `0`.

## The workflow

- `./bin/agent-bench self-check` before every commit that touches the
  runner, the tasks or the adapters.
- `./bin/agent-bench aggregate` after every recorded run, so
  `results/results.json`, the agent logs under `results/logs/` and the site
  stay in step.
- Runs are recorded in `results/runs/*.jsonl` (committed) with their
  artifacts under `results/artifacts/` (gitignored).
- Runs are cached by the fingerprint of the agent and the task: an
  unchanged (agent, task) pair with a recorded `passed`/`failed` is
  skipped, and the skip is printed.  Never present a reused record as a
  fresh measurement; `--force` exists for the true re-run.
- Work in a feature branch, commit as you go, merge to `main` only when
  the self-check is green.  A merge to `main` deploys the site through
  GitHub Pages.

## The style

Python of the runner: standard library only, no runtime dependencies, no
network in the runner itself.  Shell of the adapters: `set -euo pipefail`,
one adapter one file, exit codes of the adapter contract.  Elisp of the
Yeah driver: lexical binding, `yeah--`-style internal prefixes, no global
state.  Docs say what is measured and what is not; optimism is a bug.
