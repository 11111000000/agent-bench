# The task set

One task is one directory:

| File | What it is |
|---|---|
| `task.md` | the title, the exact prompt, and what "done" means |
| `setup/` | the files copied into a fresh workspace before the run |
| `check.sh` | the judge; it runs in the workspace and decides the outcome |

`tasks/manifest.json` is the single place the runner reads.  A prompt holds
the literal `%workspace%`, which the runner replaces with the absolute path
of the fresh workspace before any agent sees it.

## The tracks

- `tasks/emacs/` — the ten tasks of the Yeah benchmark (read a file and
  answer, fix a failing test, refactor, introspect Emacs, …).  They come from
  the Yeah repository (`bench/tasks/`), Apache-2.0, © 2026 Petr Kosov, and
  are copied unchanged: the prompts, the setups and the checks are the same.
- `tasks/general/` — language-neutral tasks (Python, logs, JSON) that no
  harness owns.  The Emacs track measures the home turf of Yeah; the general
  track measures the common ground.

## The rule every task obeys

**A check that passes before the work is a rubber stamp.**  `agent-bench
self-check` fails the stand if any check exits 0 on an untouched workspace.
The same self-check runs the null adapter — an adapter that does nothing —
and fails if the runner ever records it as `passed`.
