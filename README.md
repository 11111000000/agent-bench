# agent-bench

A neutral stand that gives the same tasks to **Yeah**, **Codex** and **Pi**,
judges them with the same checks, and publishes what happened.  It grew out
of the benchmark of the Yeah repository (`bench/` there); this repository
turns it into a comparison of harnesses, where the runner belongs to none of
the participants.

- The analysis and the fairness contract: [`DESIGN.md`](DESIGN.md)
- The task set and its rules: [`tasks/README.md`](tasks/README.md)
- The adapter contract: [`adapters/README.md`](adapters/README.md)
- The site with the results: `site/`, deployed to GitHub Pages

## The shape of it

```text
tasks/manifest.json ──▶ runner (bin/agent-bench) ──▶ results/runs/*.jsonl
        │                      │                          │
   fresh workspace      adapters/yeah.sh                aggregate
   per (task, agent)    adapters/codex.sh                 │
   per attempt          adapters/pi.sh                    ▼
        │                      │                    results/results.json
        ▼                      ▼                          │
     check.sh  ── the judge ── status                site/ (GitHub Pages)
```

## Quick start

```sh
./bin/agent-bench self-check          # no model, no credentials, no network
./bin/agent-bench run --agent codex --task read-answer
./bin/agent-bench aggregate           # rebuild results/results.json and publish agent logs
```

`aggregate` also publishes each run's agent log — the Yeah session journal,
or the transcript of the other harnesses — under `results/logs/`, scrubbed
of key-shaped strings and capped at 128 KB. The site's run log links to it.

A real run needs the credentials of every agent you invite: `YEAH_TEST_*`
for Yeah, the Codex CLI and Pi configured in `~/.codex` and `~/.config/pi`.
For a same-model run, give `--model` and the per-agent provider hints from
[`adapters/README.md`](adapters/README.md).

## The economy: unchanged versions are not re-run

Every measurement is stamped with the fingerprint of what it measured: the
adapter script, the agent's driver or CLI version, the head of the Yeah
repository for `yeah`, the logical model, the provider hints — and the hash
of the task itself (prompt, setup, check). `run` skips an (agent, task)
pair whose fingerprint matches a recorded `passed`/`failed` measurement:
the model spend already happened. `timeout`, `blocked` and `error` always
re-run — a run that was never finished is not knowledge. `--strict` never
trusts fingerprint-less records (the 60 records from before the registry
have none), `--force` measures everything fresh, `--cache-statuses`
widens or narrows what may be reused.

## The statuses

| Status | Meaning |
|---|---|
| `passed` | the agent ran and the check exited 0 |
| `failed` | the agent ran and the check exited non-zero |
| `timeout` | the turn reached its limit; the agent never finished |
| `blocked` | the provider failed; the agent was never measured |
| `error` | the harness crashed; the agent was never measured |
| `not-available` | the harness, the check or the model is missing |

A run that was never measured is never a pass and never a failure of the
agent.  No acceptance threshold is declared: the stand reports measurements,
and the verdicts belong to the person who reads them.

## License

Apache License 2.0 — see [LICENSE](LICENSE).  The Emacs track of the task
set comes from the Yeah repository, same license, © 2026 Petr Kosov.
