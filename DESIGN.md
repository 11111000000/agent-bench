# The design of the stand

> The question: Yeah already has a stand that tests Yeah (`bench/` in the
> Yeah repository).  How do we build the next one — the stand that compares
> Yeah, Pi and Codex on the same tasks, publishes the results, and can be
> trusted by someone who roots for none of them?

## 1. What the existing stand already gives

The benchmark of the Yeah repository is a good foundation, and this stand
keeps what it proved:

- **A task is a directory** with a prompt, a `setup/` and a `check.sh`; the
  prompt names `%workspace%`, the runner substitutes the absolute path of a
  fresh temporary workspace.
- **The check decides.**  The runner never decides the outcome; it runs the
  task's check in the workspace and records the exit code.
- **A check that passes before the work is a rubber stamp.**  The
  self-check fails if any check exits 0 on an untouched workspace.
- **A harness that could not run is never a pass.**  `skipped`,
  `not-available` and provider failures are separate from `failed`.
- **The harness gets the end of its stdin at once** (`< /dev/null`), a rule
  the pilot of 2026-11-15 paid for: a harness that reads its input waits for
  a pipe that never ends and is counted as a failure it never had.

What the existing stand does not give is symmetry.  Its runner lives inside
the Yeah repository, drives Yeah in-process through the Emacs Lisp API, and
treats every other harness as one external command template.  That is the
right shape for testing Yeah, and the wrong shape for comparing harnesses:
the participant that owns the runner is also the participant with the
fast path.

## 2. The decision: a separate repository, a neutral runner

The comparison stand is its own repository (`agent-bench`) with its own
runner, and **every harness is an adapter**: a shell script that receives
the workspace, the prompt and the model label in the environment, runs its
agent, and exits by one contract (`adapters/README.md`).  Yeah runs through
`adapters/yeah.sh` exactly like Codex and Pi run through theirs.  The
Emacs-Lisp driver of the Yeah adapter is modelled on `bench/run-bench.el`
of the Yeah repository — the same tool allowlist, the same answerer, the
same system prompt — so the Yeah measured here is the Yeah that repository
measures.

The task set starts from the ten tasks of the Yeah benchmark, copied
unchanged into `tasks/emacs/` (track `emacs`), and adds a `general` track of
language-neutral tasks (Python, logs, JSON).  The Emacs track is the home
turf of Yeah; the general track is the common ground.  Both are reported,
and the site never merges them into one number.

## 3. The fairness contract

1. **The same prompt.**  Verbatim, after `%workspace%` substitution; every
   other character is the task's own text.
2. **The same fresh workspace.**  One per (task, agent, attempt), prepared
   from `setup/`, initialized as a git repository so the patch the agent
   made is evidence.
3. **The same check.**  One `check.sh` per task judges every agent, run in
   the workspace with a check timeout.
4. **The same turn limit.**  One timeout for every adapter; a run that
   reaches it is `timeout`, not `failed`.
5. **The same stdin rule.**  Every adapter runs with stdin closed at once.
6. **No orphan processes.**  Every adapter runs in its own process group;
   the runner stops the group (SIGTERM, then SIGKILL) when the limit
   passes.  A server that outlives its measurement is a measurement that
   never ended.
7. **The model policy is explicit.**  `--model M` is a logical label passed
   to every adapter, which resolves it to its own provider configuration
   (`adapters/README.md`).  The stand records the label and what the adapter
   reported; "same model" runs and "default" runs are reported separately,
   never mixed.

Fairness is not pretending the harnesses are identical.  Each agent keeps
its own tools, its own configuration and its own provider credentials —
that is what is being compared.  The contract only holds fixed what is
neither the agent nor the model: the task, the workspace, the check, the
limits and the judge.

## 4. What is measured, and what is not

Measured: the status (§ README), the exit codes, the wall-clock of the
turn, the check duration, the usage the adapter can extract honestly
(tokens, tool calls, model requests), the patch, the transcript.

Not measured, on purpose:

- **No verdict.**  The stand reports measurements; the reader decides.
  "Yeah is as good as Codex" is a sentence a person writes after reading
  the evidence, with the owner of the comparison named.
- **No threshold.**  A pass rate is printed, not judged.
- **No normalized cost.**  Tokens of different providers are not converted
  to money by the runner; a human does that with the prices of the day.

Absent usage is recorded as `null`, never as `0`: a number the adapter
could not extract is not a cost of zero.

## 5. The known biases, said out loud

- **The Emacs track favours Yeah.**  Ten of the first thirteen tasks are
  Elisp tasks judged by Emacs.  That is why the tracks are separate and why
  the general track exists; more neutral tasks are open work.
- **Same-host runs are not sealed.**  The workspace is fresh, but the task
  sources live on the same machine, and an agent that goes looking for
  `check.sh` outside its workspace can read it.  The fix is a container or
  a VM per run (roadmap); until then, transcripts that show a walk outside
  the workspace are part of the evidence.
- **One attempt is an anecdote.**  `--repeat` exists; pass-rate comparisons
  need several attempts per task before any statistical claim.
- **Token accounting is incomparable.**  The shape of a request (system
  prompt, tool schema, history) differs per harness; tokens are reported
  per harness and compared only within one.

## 6. The site

`site/` is a static page without a build step: it fetches
`results/results.json` and renders the summary, the task matrix and the run
log.  GitHub Pages deploys it from `main` (`.github/workflows/pages.yml`).
The page carries the date of the last run and links back to the repository;
it shows the statuses as they are, including `blocked` and `timeout`,
because a site that hides the runs that were never measured is a site that
lies by colour.

## 7. The roadmap, in order

1. Repeated attempts and simple confidence intervals per (task, agent).
2. A container per run, so the tasks are sealed from the host.
3. More adapters (`opencode` is the next obvious one) and more neutral tasks.
4. Public transcripts for the runs behind each published row.
5. Cost normalization done by a person, recorded beside the numbers.

## 8. The economy contract

Model spend is the running cost of the stand, so a re-run must buy
knowledge, not habit.  Each record carries the fingerprint of what it
measured: the adapter script, the agent's driver or CLI version, the head
of the Yeah repository, the logical model, the provider hints, the
fingerprint version — and the hash of the task (prompt, setup, check).
`run` reuses a past `passed`/`failed` measurement when the fingerprint
matches and says so in its output; a reuse is never silent.

What is *not* reusable: `timeout`, `blocked`, `error` — a run that never
finished measures nothing, and finishing it is exactly what the re-run is
for.  Records written before the fingerprint registry carry no fingerprint;
by default the stand trusts them (with a printed notice) because their
owner watched those versions land, and `--strict` exists for the moment
that trust is not wanted.  `--force` measures everything fresh.  Attempts
beyond the first are always fresh: repeats exist to measure variance, and
variance does not repeat on command.
