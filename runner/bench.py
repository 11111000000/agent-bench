#!/usr/bin/env python3
"""The neutral runner of the agent bench.

One command, three contracts:

* every agent — Yeah, Codex, Pi — runs through the same adapter protocol;
* the workspace of every run is fresh, and its check decides the outcome;
* a run that was never measured is never called a pass.

Exit codes follow the house rule: 0 pass, 1 fail, 2 input error,
3 unknown.  Unknown is not pass.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESULTS = Path(os.environ.get("AGENT_BENCH_RESULTS_DIR", ROOT / "results"))
RUNS = RESULTS / "runs"
ARTIFACTS = RESULTS / "artifacts"

CHECK_TIMEOUT = int(os.environ.get("AGENT_BENCH_CHECK_TIMEOUT", "300"))
GRACE_SECONDS = 5.0
CACHE_STATUSES_DEFAULT = "passed,failed"
# Bump when the meaning of a measurement changes (classification, capture,
# environment wiring): old fingerprints then stop matching on purpose.
FINGERPRINT_VERSION = "1"
LOG_MAX_BYTES = 131072
LOG_KEEP_HEAD = 32768

# The published log must not carry key-shaped strings.  The patterns are
# deliberately narrow: a path like sk-gobject-introspection-1 is a library,
# not a secret, and stays in the log.
SECRET_PATTERNS = (
    (re.compile(r"sk-[A-Za-z0-9]{20,}"), "sk-***"),
    (re.compile(r"Bearer [A-Za-z0-9._-]{20,}"), "Bearer ***"),
    (re.compile(r"\b[A-Fa-f0-9]{32,}\b"), "***"),
)

# The markers of a failure of the provider or of the transport to it, in the
# tail of a transcript.  A provider that fails is not an agent that fails:
# the run it stopped was never measured.  The list grows from the markers of
# the Yeah benchmark and from the failures the stand meets.
PROVIDER_MARKERS = (
    "overloaded_error",
    "rate_limit",
    "rate limit",
    "server_error",
    "insufficient capacity",
    "service unavailable",
    "no available channel",
    ":http_code \"5",
    "http_code 5",
    "http 5",
    "curl failed",
    "exit code 28",
    "connection timed out",
    "could not resolve host",
    "connection refused",
    "network is unreachable",
    "empty reply from server",
    "recv failure",
    "no models match",
    "usage limit exceeded",
    "usageLimitExceeded",
    "insufficient quota",
    "402 payment required",
    "quota exceeded",
)

STATUS_ORDER = (
    "passed",
    "failed",
    "timeout",
    "blocked",
    "error",
    "skipped",
    "not-available",
)


def log(message: str) -> None:
    print(message, flush=True)


def load_manifest() -> list[dict]:
    path = ROOT / "tasks" / "manifest.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as err:
        raise SystemExit(f"agent-bench: cannot read {path}: {err}")
    tasks = data.get("tasks")
    if not isinstance(tasks, list) or not tasks:
        raise SystemExit("agent-bench: the task set is empty or malformed")
    return tasks


def select_tasks(tasks: list[dict], ids: list[str], tracks: list[str]) -> list[dict]:
    selected = []
    for task in tasks:
        if ids and task["id"] not in ids:
            continue
        if tracks and task.get("track", "general") not in tracks:
            continue
        selected.append(task)
    unknown = [task_id for task_id in ids if task_id not in {t["id"] for t in tasks}]
    if unknown:
        raise SystemExit(f"agent-bench: unknown task(s): {', '.join(unknown)}")
    if not selected:
        raise SystemExit("agent-bench: no task is selected")
    return selected


def run_logged(
    command: list[str],
    cwd: Path,
    output_path: Path,
    timeout: float,
    env: dict[str, str] | None = None,
) -> tuple[int, bool]:
    """Run COMMAND in its own process group, log stdout+stderr, never orphan it.

    The command gets the end of its standard input at once: a harness that
    reads its input must not wait for a pipe that never ends.
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("wb") as output:
        process = subprocess.Popen(
            command,
            cwd=str(cwd),
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
            env=env,
            start_new_session=True,
        )
        try:
            exit_code = process.wait(timeout=timeout)
            return exit_code, False
        except subprocess.TimeoutExpired:
            _stop_group(process)
            return process.returncode if process.returncode is not None else 124, True


def _stop_group(process: subprocess.Popen) -> None:
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        process.wait(timeout=GRACE_SECONDS)
        return
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    try:
        process.wait(timeout=GRACE_SECONDS)
    except subprocess.TimeoutExpired:
        pass


def prepare_workspace(task: dict, workspace: Path) -> None:
    """Give TASK a fresh workspace with its setup copied in, under git."""
    if workspace.exists():
        shutil.rmtree(workspace)
    workspace.mkdir(parents=True)
    setup = ROOT / task["directory"] / "setup"
    if setup.is_dir():
        for entry in setup.iterdir():
            target = workspace / entry.name
            if entry.is_dir():
                shutil.copytree(entry, target)
            else:
                shutil.copy2(entry, target)
                if os.access(entry, os.X_OK):
                    os.chmod(target, os.stat(target).st_mode | 0o111)
    # A git repository in the workspace is evidence: after the run, the diff
    # of the repository is the patch the agent made.
    if shutil.which("git"):
        subprocess.run(
            ["git", "init", "-q"],
            cwd=str(workspace),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        subprocess.run(
            ["git", "add", "-A"],
            cwd=str(workspace),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        subprocess.run(
            ["git", "-c", "user.name=agent-bench", "-c",
             "user.email=agent-bench@example.invalid", "commit", "-q", "-m", "setup"],
            cwd=str(workspace),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )


def check_command(task: dict) -> list[str]:
    """Return the command that judges TASK, run in its workspace."""
    directory = ROOT / task["directory"]
    words = shlex.split(task.get("check", "bash check.sh"))
    resolved = []
    for word in words:
        if word in ("check.sh", "./check.sh"):
            resolved.append(str(directory / "check.sh"))
        elif word.startswith("./"):
            resolved.append(str(directory / word[2:]))
        else:
            resolved.append(word)
    return resolved


def provider_marker(text: str) -> str | None:
    if not text:
        return None
    tail = text[-8000:].lower()
    for marker in PROVIDER_MARKERS:
        if marker.lower() in tail:
            return marker
    return None


def excerpt(text: str, limit: int = 160) -> str:
    if not text:
        return ""
    lines = [line for line in text.splitlines() if line.strip()]
    one = " | ".join(lines[-2:]) if lines else ""
    one = re.sub(r"\s+", " ", one).strip()
    return one[: limit - 3] + "..." if len(one) > limit else one


def relative(path: Path) -> str:
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


# --- Отпечатки версий: во что упирается измерение. ---

def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:16]


def file_hash(path: Path) -> str:
    try:
        return _sha256(path.read_bytes())
    except OSError:
        return "missing"


def tree_hash(directory: Path) -> str:
    parts = []
    if directory.is_dir():
        for path in sorted(p for p in directory.rglob("*") if p.is_file()):
            parts.append(f"{path.relative_to(directory)}:{file_hash(path)}")
    return _sha256("\n".join(parts).encode("utf-8"))


def _cli_first_line(command: list[str]) -> str:
    try:
        result = subprocess.run(
            command, capture_output=True, text=True, timeout=30, check=False
        )
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    output = (result.stdout or result.stderr or "").strip()
    return output.splitlines()[0][:80] if output else "unknown"


def agent_fingerprint(agent: str, model: str) -> str:
    """Return what the measurement is actually attached to.

    The fingerprint covers the adapter script, the agent's own driver or
    CLI version, the logical model, the provider hints of the adapter and
    the fingerprint version itself.  Two runs of the same agent with the
    same fingerprint measure the same thing; a different one says nothing
    about the past and forces a fresh measurement.
    """
    parts = {
        "fp_version": FINGERPRINT_VERSION,
        "agent": agent,
        "model": model or "",
        "adapter": file_hash(ROOT / "adapters" / f"{agent}.sh"),
        "codex_provider": os.environ.get("AGENT_BENCH_CODEX_PROVIDER", ""),
        "pi_provider": os.environ.get("AGENT_BENCH_PI_PROVIDER", ""),
    }
    if agent == "yeah":
        parts["driver"] = file_hash(ROOT / "adapters" / "yeah" / "one-task.el")
        lib = Path(os.environ.get("YEAH_LIB", Path.home() / "Projects/yeah/lib"))
        parts["yeah_head"] = _cli_first_line(
            ["git", "-C", str(lib.parent), "rev-parse", "--short=12", "HEAD"]
        )
    elif agent == "codex":
        parts["cli"] = _cli_first_line(["codex", "--version"])
    elif agent == "pi":
        parts["cli"] = _cli_first_line(["pi", "--version"])
    blob = json.dumps(parts, sort_keys=True, ensure_ascii=False)
    return _sha256(blob.encode("utf-8"))


def task_fingerprint(task: dict) -> str:
    """Return the hash of everything that defines the task."""
    parts = {
        "id": task.get("id"),
        "track": task.get("track"),
        "title": task.get("title"),
        "prompt": task.get("prompt"),
        "check": task.get("check"),
        "setup": tree_hash(ROOT / task["directory"] / "setup"),
        "check_sh": file_hash(ROOT / task["directory"] / "check.sh"),
    }
    blob = json.dumps(parts, sort_keys=True, ensure_ascii=False)
    return _sha256(blob.encode("utf-8"))


def load_cache() -> dict:
    """Return the newest recorded measurement per (agent, task, attempt)."""
    cache: dict = {}
    if not RUNS.is_dir():
        return cache
    for path in sorted(RUNS.glob("*.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            key = (record.get("agent"), record.get("task"), record.get("attempt", 1))
            cache[key] = record
    return cache


def find_cached(cache: dict, agent: str, task: dict, attempt: int,
                agent_fp: str, args: argparse.Namespace):
    """Return (record, why) for a reusable past measurement, or (None, reason).

    Only statuses in --cache-statuses are reusable: a pass and a fail are
    measurements; a timeout, a provider failure or a crash is a run that
    deserves its re-run.  A record with a fingerprint is reused only when
    the fingerprint matches.  A record without one predates the fingerprint
    registry: by default it is trusted until --strict says otherwise — and
    the trust is printed, never silent.
    """
    record = cache.get((agent, task["id"], attempt))
    if record is None:
        return None, "no past measurement"
    if record.get("status") not in args.cache_statuses:
        return None, f"status {record.get('status')} is not reusable"
    if args.force:
        return None, "--force"
    recorded_fp = record.get("agent_fp")
    if recorded_fp is None:
        if args.strict:
            return None, "--strict: the record carries no fingerprint"
        return record, "legacy record without fingerprint, assumed unchanged"
    if recorded_fp != agent_fp:
        return None, f"agent changed: {recorded_fp} -> {agent_fp}"
    recorded_task_fp = record.get("task_fp")
    if recorded_task_fp and recorded_task_fp != task_fingerprint(task):
        return None, "task changed"
    return record, "fingerprint matches"


def measure(
    task: dict,
    agent: str,
    model: str,
    artifacts_dir: Path,
    timeout: float,
    attempt: int,
) -> dict:
    """Run AGENT on TASK once and return the record of the measurement."""
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    workspace = artifacts_dir / "workspace"
    prepare_workspace(task, workspace)

    prompt = task["prompt"].replace("%workspace%", str(workspace))
    prompt_file = artifacts_dir / "prompt.txt"
    prompt_file.write_text(prompt, encoding="utf-8")
    transcript = artifacts_dir / "transcript.txt"
    check_output = artifacts_dir / "check-output.txt"
    adapter_json_path = artifacts_dir / "adapter.json"

    env = dict(os.environ)
    env.update(
        {
            "AGENT_BENCH_TASK_ID": task["id"],
            "AGENT_BENCH_WORKSPACE": str(workspace),
            "AGENT_BENCH_PROMPT_FILE": str(prompt_file),
            "AGENT_BENCH_ARTIFACTS": str(artifacts_dir),
            "AGENT_BENCH_TIMEOUT": str(int(timeout)),
        }
    )
    if model:
        env["AGENT_BENCH_MODEL"] = model

    adapter = ROOT / "adapters" / f"{agent}.sh"
    if not adapter.is_file():
        raise SystemExit(f"agent-bench: no adapter for {agent}: {adapter}")

    started = time.monotonic()
    adapter_exit, timed_out = run_logged(
        ["bash", str(adapter)], workspace, transcript, timeout, env
    )
    duration = time.monotonic() - started

    check_started = time.monotonic()
    check_exit, _ = run_logged(
        check_command(task), workspace, check_output, CHECK_TIMEOUT, env
    )
    check_duration = time.monotonic() - check_started

    changes = artifacts_dir / "changes.patch"
    if shutil.which("git"):
        subprocess.run(
            ["git", "add", "-A"],
            cwd=str(workspace),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        diff = subprocess.run(
            ["git", "diff", "--cached", "--binary"],
            cwd=str(workspace),
            capture_output=True,
            text=True,
            check=False,
        )
        changes.write_text(diff.stdout, encoding="utf-8")

    adapter_json: dict = {}
    if adapter_json_path.is_file():
        try:
            adapter_json = json.loads(adapter_json_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            adapter_json = {}

    transcript_text = transcript.read_text(encoding="utf-8", errors="replace")
    check_text = check_output.read_text(encoding="utf-8", errors="replace")
    declared = adapter_json.get("provider_error")
    marker = declared or provider_marker(transcript_text)
    usage = adapter_json.get("usage") or None

    status = classify(adapter_exit, timed_out, check_exit, declared)
    reason = describe(
        status, adapter_exit, timed_out, check_exit, marker, check_text
    )

    return {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "agent": agent,
        "model": adapter_json.get("model") or model or "default",
        "task": task["id"],
        "track": task.get("track", "general"),
        "title": task.get("title", task["id"]),
        "attempt": attempt,
        "status": status,
        "adapter_exit": adapter_exit,
        "check_exit": check_exit,
        "timed_out": timed_out,
        "duration_seconds": round(duration, 3),
        "check_duration_seconds": round(check_duration, 3),
        "reason": reason,
        "usage": usage,
        "provider_error": marker if isinstance(marker, str) else None,
        "artifacts": {
            "workspace": relative(workspace),
            "transcript": relative(transcript),
            "changes": relative(changes),
            "check_output": relative(check_output),
            "adapter_json": relative(adapter_json_path),
        },
    }


def classify(
    adapter_exit: int,
    timed_out: bool,
    check_exit: int | None,
    declared: object,
) -> str:
    """Return the status of one measurement.

    `blocked` requires the adapter itself to declare a provider failure --
    through its exit code 4 or through adapter.json.  A marker that a
    transcript tail merely contains is not a provider failure: pi prints
    its model warnings on every run, and an agent may quote a provider
    error while doing its work.  Only the adapter knows.
    """
    if adapter_exit == 3:
        return "not-available"
    if timed_out and check_exit != 0:
        return "timeout"
    if (adapter_exit == 4 or declared) and check_exit != 0:
        return "blocked"
    if adapter_exit not in (0,) and check_exit != 0:
        return "error"
    if check_exit == 0:
        return "passed"
    if check_exit in (126, 127):
        return "not-available"
    return "failed"


def describe(
    status: str,
    adapter_exit: int,
    timed_out: bool,
    check_exit: int | None,
    marker: object,
    check_text: str,
) -> str:
    parts = []
    if status == "passed":
        parts.append("the check exited 0")
    elif status == "failed":
        parts.append(f"the check exited {check_exit}: {excerpt(check_text)}")
    elif status == "timeout":
        parts.append(
            f"the turn reached its limit and was stopped; the check exited "
            f"{check_exit}: {excerpt(check_text)}"
        )
    elif status == "blocked":
        parts.append(
            f"the provider failed, so the agent was not measured: {marker}; "
            f"the check exited {check_exit}"
        )
    elif status == "error":
        parts.append(
            f"the adapter exited {adapter_exit} before the agent finished; "
            f"the check exited {check_exit}"
        )
    elif status == "not-available":
        parts.append(
            f"the harness or the check could not run "
            f"(adapter exit {adapter_exit}, check exit {check_exit})"
        )
    if adapter_exit != 0 and status not in ("blocked", "not-available", "error"):
        parts.append(f"the adapter exited {adapter_exit}")
    if (
        status not in ("blocked",)
        and isinstance(marker, str)
        and marker
        and marker not in (" ".join(parts))
    ):
        parts.append(f"a provider marker appeared in the transcript: {marker}")
    return "; ".join(parts)


def table(records: list[dict]) -> None:
    if not records:
        return
    headers = ("TASK", "AGENT", "STATUS", "CHECK", "REASON")
    rows = [
        (
            r["task"],
            r["agent"],
            r["status"],
            str(r["check_exit"]) if r["check_exit"] is not None else "-",
            (r.get("reason") or "")[:72],
        )
        for r in records
    ]
    widths = [
        max(len(headers[i]), *(len(row[i]) for row in rows)) for i in range(5)
    ]
    log("  ".join(headers[i].ljust(widths[i]) for i in range(5)))
    for row in rows:
        log("  ".join(row[i].ljust(widths[i]) for i in range(4)) + "  " + row[4])


def write_record(run_id: str, record: dict) -> None:
    RUNS.mkdir(parents=True, exist_ok=True)
    path = RUNS / f"{run_id}.jsonl"
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")


def command_run(args: argparse.Namespace) -> int:
    tasks = select_tasks(load_manifest(), args.task or [], args.track or [])
    agents = args.agent
    for agent in agents:
        if not (ROOT / "adapters" / f"{agent}.sh").is_file():
            log(f"agent-bench: no adapter for {agent}")
            return 2
    cache = load_cache()
    records = []
    fresh = 0
    reused = 0
    for agent in agents:
        run_id = f"{time.strftime('%Y%m%dT%H%M%SZ')}-{agent}"
        agent_fp = agent_fingerprint(agent, args.model)
        for task in tasks:
            task_fp = task_fingerprint(task)
            for attempt in range(1, args.repeat + 1):
                cached, why = find_cached(cache, agent, task, attempt, agent_fp, args)
                if cached is not None:
                    reused += 1
                    row = dict(cached)
                    row["reason"] = f"кэш ({why}): " + (row.get("reason") or "")
                    records.append(row)
                    log(f"skip: {agent} on {task['id']} (attempt {attempt}) — "
                        f"{why}, reused {cached.get('run_id')}")
                    continue
                log(f"run: {agent} on {task['id']} (attempt {attempt}) — {why}")
                record = measure(
                    task,
                    agent,
                    args.model,
                    ARTIFACTS / run_id / f"{task['id']}-{attempt:02d}",
                    args.timeout,
                    attempt,
                )
                record["run_id"] = run_id
                record["agent_fp"] = agent_fp
                record["task_fp"] = task_fp
                record["fp_version"] = FINGERPRINT_VERSION
                fresh += 1
                records.append(record)
                write_record(run_id, record)
    table(records)
    bad = [r for r in records if r["status"] in ("error", "not-available", "skipped")]
    log("")
    log(f"the apparatus did its work: {fresh} fresh measurement(s), "
        f"{reused} reused from cache (model spend saved)")
    if bad:
        log(f"{len(bad)} measurement(s) were never made; unknown is not pass")
    return 0


def command_self_check(args: argparse.Namespace) -> int:
    del args
    tasks = load_manifest()
    problems: list[str] = []

    # 1. The task set is well formed.
    ids = [task["id"] for task in tasks]
    if len(ids) != len(set(ids)):
        problems.append("the manifest holds a duplicate task id")
    for task in tasks:
        directory = ROOT / task["directory"]
        if not directory.is_dir():
            problems.append(f"{task['id']}: no directory {task['directory']}")
            continue
        if not task.get("prompt", "").strip():
            problems.append(f"{task['id']}: the prompt is empty")
        if "%workspace%" not in task.get("prompt", ""):
            problems.append(f"{task['id']}: the prompt names no %workspace%")
        if not (directory / "task.md").is_file():
            problems.append(f"{task['id']}: no task.md")
        check = directory / "check.sh"
        if not check.is_file():
            problems.append(f"{task['id']}: no check.sh")
        elif not os.access(check, os.X_OK):
            problems.append(f"{task['id']}: check.sh is not executable")
    if problems:
        for problem in problems:
            log(f"self-check: {problem}")
        return 1

    # 2. Every check bites: it fails on an untouched workspace.
    scratch = ARTIFACTS / "self-check"
    for task in tasks:
        workspace = scratch / "rubber-stamp" / task["id"] / "workspace"
        prepare_workspace(task, workspace)
        output = scratch / "rubber-stamp" / task["id"] / "check-output.txt"
        exit_code, _ = run_logged(
            check_command(task), workspace, output, CHECK_TIMEOUT
        )
        if exit_code == 0:
            problems.append(
                f"{task['id']}: the check passes before the work (rubber stamp)"
            )
        else:
            log(f"self-check: {task['id']}: the check bites (exit {exit_code})")

    # 3. The runner is honest: an adapter that does nothing is never a pass.
    for task in tasks:
        record = measure(
            task,
            "null",
            "",
            scratch / "honesty" / task["id"],
            30.0,
            1,
        )
        if record["status"] == "passed":
            problems.append(
                f"{task['id']}: the null adapter was recorded as passed"
            )
        else:
            log(
                f"self-check: {task['id']}: the null adapter is "
                f"{record['status']}, never passed"
            )

    if problems:
        for problem in problems:
            log(f"self-check: {problem}")
        return 1
    log("self-check: the task set is measurable and the runner is honest")
    return 0


def command_aggregate(args: argparse.Namespace) -> int:
    del args
    records = []
    for path in sorted(RUNS.glob("*.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                try:
                    records.append(json.loads(line))
                except json.JSONDecodeError as err:
                    log(f"aggregate: skipping a broken line in {path}: {err}")
    records.sort(key=lambda r: (r.get("timestamp", ""), r.get("agent", "")))

    logs_dir = RESULTS / "logs"
    published = 0
    for record in records:
        export_agent_log(record, logs_dir)
        if record.get("log"):
            published += 1

    agents: dict[str, dict] = {}
    for record in records:
        agent = agents.setdefault(
            record["agent"],
            {
                "agent": record["agent"],
                "models": [],
                "tasks_measured": 0,
                "passed": 0,
                "failed": 0,
                "timeout": 0,
                "blocked": 0,
                "error": 0,
                "skipped": 0,
                "not_available": 0,
            },
        )
        status = record["status"].replace("-", "_")
        if status in agent:
            agent[status] += 1
        if status in ("passed", "failed", "timeout", "blocked", "error"):
            agent["tasks_measured"] += 1
        if record.get("model") and record["model"] not in agent["models"]:
            agent["models"].append(record["model"])
    for agent in agents.values():
        decided = agent["passed"] + agent["failed"]
        agent["pass_rate"] = (
            round(agent["passed"] / decided, 3) if decided else None
        )

    summary = {
        "records": len(records),
        "tasks": len(load_manifest()),
        "agents": sorted(agents.values(), key=lambda a: a["agent"]),
        "last_run": records[-1]["timestamp"] if records else None,
    }
    output = {
        "schema": 1,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "repo": "https://github.com/11111000000/agent-bench",
        "summary": summary,
        "runs": records,
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "results.json").write_text(
        json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    log(f"aggregate: {len(records)} record(s) -> results/results.json")
    log(f"aggregate: {published} agent log(s) -> results/logs/")
    return 0


def export_agent_log(record: dict, logs_dir: Path) -> None:
    """Publish the agent's own log beside its verdict.

    For Yeah the log is the session journal — the tool calls and the
    answers of the run.  For every other harness it is the transcript the
    adapter wrote.  A log that is not there is published as nothing: the
    record says null, and the site shows no link.  The log is scrubbed of
    key-shaped strings and capped at {} bytes; a capped log keeps its head
    and its tail and says in the middle that it was capped.
    """.format(LOG_MAX_BYTES)
    artifacts = record.get("artifacts") or {}
    adapter_json = {}
    adapter_path = artifacts.get("adapter_json")
    if adapter_path:
        path = ROOT / adapter_path
        if path.is_file():
            try:
                adapter_json = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                adapter_json = {}

    candidates = []
    session_path = adapter_json.get("session_path")
    if isinstance(session_path, str) and session_path:
        candidates.append(("journal", Path(session_path)))
    transcript_path = artifacts.get("transcript")
    if transcript_path:
        candidates.append(("transcript", ROOT / transcript_path))

    source = None
    for kind, path in candidates:
        if path.is_file() and path.stat().st_size > 0:
            source = (kind, path)
            break
    if source is None:
        record["log"] = None
        return
    kind, path = source

    text = path.read_text(encoding="utf-8", errors="replace")
    for pattern, replacement in SECRET_PATTERNS:
        text = pattern.sub(replacement, text)
    data = text.encode("utf-8")
    truncated = len(data) > LOG_MAX_BYTES
    if truncated:
        tail_keep = LOG_MAX_BYTES - LOG_KEEP_HEAD
        marker = (
            f"\n\n… лог обрезан до {LOG_MAX_BYTES} байт: "
            f"показано начало и конец; полный файл остался на машине стенда …\n\n"
        ).encode("utf-8")
        data = data[:LOG_KEEP_HEAD] + marker + data[-tail_keep:]

    run_id = record.get("run_id") or "unknown-run"
    out = logs_dir / str(run_id) / f"{record.get('task', 'task')}-{record.get('attempt', 1):02d}.log"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    record["log"] = {
        "path": relative(out),
        "bytes": len(data),
        "truncated": truncated,
        "source": kind,
    }


def main() -> int:
    parser = argparse.ArgumentParser(prog="agent-bench")
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="run agents on tasks and record measurements")
    run.add_argument("--agent", action="append", default=None,
                     help="adapter to run (yeah, codex, pi, null); repeatable")
    run.add_argument("--task", action="append", default=None,
                     help="task id; repeatable; default: every task")
    run.add_argument("--track", action="append", default=None,
                     help="task track (emacs, general); repeatable")
    run.add_argument("--model", default="",
                     help="the logical model label recorded and passed to adapters")
    run.add_argument("--repeat", type=int, default=1,
                     help="attempts per (task, agent)")
    run.add_argument("--timeout", type=float, default=900.0,
                     help="seconds one agent turn may run (default 900)")
    run.add_argument("--force", action="store_true",
                     help="ignore the cache, measure everything fresh")
    run.add_argument("--strict", action="store_true",
                     help="never reuse records that carry no fingerprint")
    run.add_argument("--cache-statuses", default=CACHE_STATUSES_DEFAULT,
                     help="statuses reusable from cache "
                          "(default: %s); timeout/blocked/error always re-run"
                          % CACHE_STATUSES_DEFAULT)
    run.set_defaults(func=command_run)

    check = sub.add_parser("self-check", help="prove the apparatus without a model")
    check.set_defaults(func=command_self_check)

    aggregate = sub.add_parser("aggregate", help="rebuild results/results.json")
    aggregate.set_defaults(func=command_aggregate)

    args = parser.parse_args()
    if getattr(args, "agent", None) is None:
        args.agent = ["yeah", "codex", "pi"]
    if getattr(args, "cache_statuses", None):
        args.cache_statuses = {s.strip() for s in args.cache_statuses.split(",") if s.strip()}
    try:
        return args.func(args)
    except KeyboardInterrupt:
        log("agent-bench: interrupted")
        return 3


if __name__ == "__main__":
    sys.exit(main())
