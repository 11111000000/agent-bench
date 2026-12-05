/* The site of the stand: it renders results/results.json as it is.
   It never computes a verdict, never hides a run that was never measured,
   and never turns an absent number into a zero. */

const STATUS_LABEL = {
  passed: "passed",
  failed: "failed",
  timeout: "timeout",
  blocked: "blocked",
  error: "error",
  skipped: "skipped",
  "not-available": "not-available",
};

const STATUS_CLASS = {
  passed: "passed",
  failed: "failed",
  timeout: "timeout",
  blocked: "blocked",
  error: "error",
  skipped: "na",
  "not-available": "na",
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function badge(status) {
  return `<span class="badge ${STATUS_CLASS[status] ?? "none"}">${esc(STATUS_LABEL[status] ?? status)}</span>`;
}

function fmtDuration(seconds) {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

function fmtNumber(value) {
  return value == null ? "—" : String(value);
}

function fmtWhen(iso) {
  return iso ? iso.replace("T", " ").replace("Z", " UTC") : "—";
}

function metric(label, value, sub) {
  return `<div class="card"><div class="label">${esc(label)}</div>` +
    `<div class="value">${esc(value)}</div>` +
    (sub ? `<div class="sub">${esc(sub)}</div>` : "") + `</div>`;
}

async function main() {
  const root = document.getElementById("summary");
  let data;
  try {
    const response = await fetch("results/results.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (err) {
    root.innerHTML = `<div class="error-box">results/results.json could not be loaded: ${esc(err.message)}</div>`;
    return;
  }

  const summary = data.summary || {};
  const runs = Array.isArray(data.runs) ? data.runs : [];
  const agents = (summary.agents || []).map((a) => a.agent);
  const tasksById = new Map();
  for (const run of runs) tasksById.set(run.task, { id: run.task, track: run.track, title: run.title });

  root.innerHTML =
    metric("agents", agents.length || "—", agents.join(", ") || "no runs yet") +
    metric("tasks", summary.tasks ?? "—", "emacs + general tracks") +
    metric("measurements", summary.records ?? 0, "recorded runs") +
    metric("last run", summary.last_run ? summary.last_run.slice(0, 10) : "—",
           fmtWhen(summary.last_run).slice(11));

  renderAgents(summary.agents || []);
  renderMatrix(runs, agents);
  renderRuns(runs);
  document.getElementById("footer-note").textContent =
    `generated ${fmtWhen(data.generated_at)} · ${summary.records ?? 0} measurements · no threshold declared`;
}

function renderAgents(agents) {
  const host = document.getElementById("agent-table");
  if (!agents.length) {
    host.innerHTML = `<div class="empty">No agent has been measured yet.</div>`;
    return;
  }
  const rows = agents.map((a) => {
    const rate = a.pass_rate == null ? "—" : `${Math.round(a.pass_rate * 100)}%`;
    return `<tr>
      <td class="mono">${esc(a.agent)}</td>
      <td class="mono">${esc((a.models || []).join(", ") || "—")}</td>
      <td class="num">${fmtNumber(a.tasks_measured)}</td>
      <td class="num">${a.passed ?? 0}</td>
      <td class="num">${a.failed ?? 0}</td>
      <td class="num">${a.timeout ?? 0}</td>
      <td class="num">${a.blocked ?? 0}</td>
      <td class="num">${a.error ?? 0}</td>
      <td class="num">${a.not_available ?? 0}</td>
      <td class="num"><strong>${esc(rate)}</strong></td>
    </tr>`;
  }).join("");
  host.innerHTML = `<div class="table-wrap"><table>
    <thead><tr>
      <th>agent</th><th>models</th><th class="num">measured</th>
      <th class="num">passed</th><th class="num">failed</th><th class="num">timeout</th>
      <th class="num">blocked</th><th class="num">error</th><th class="num">n/a</th>
      <th class="num">pass rate</th>
    </tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">pass rate = passed / (passed + failed); timeout, blocked and error are excluded on purpose.</p>`;
}

function renderMatrix(runs, agents) {
  const host = document.getElementById("matrix-table");
  if (!runs.length) {
    host.innerHTML = `<div class="empty">No measurements yet. Run <code>./bin/agent-bench run</code> and <code>./bin/agent-bench aggregate</code>.</div>`;
    return;
  }
  const latest = new Map();
  for (const run of runs) {
    const key = `${run.agent}\u0000${run.task}`;
    latest.set(key, run); // runs are sorted oldest → newest
  }
  const tasks = [...new Map(runs.map((r) => [r.task, r])).values()]
    .sort((a, b) => (a.track ?? "").localeCompare(b.track ?? "") || a.id.localeCompare(b.id));
  const tracks = [...new Set(tasks.map((t) => t.track ?? "general"))];

  const rows = [];
  for (const track of tracks) {
    rows.push(`<tr class="track"><td colspan="${agents.length + 2}">${esc(track)} track</td></tr>`);
    for (const task of tasks.filter((t) => (t.track ?? "general") === track)) {
      const cells = agents.map((agent) => {
        const run = latest.get(`${agent}\u0000${task.id}`);
        if (!run) return `<td><span class="badge none">no run</span></td>`;
        const meta = `${fmtDuration(run.duration_seconds)} · ${esc(run.model || "default")}`;
        return `<td><div class="cell">${badge(run.status)}<span class="meta">${meta}</span></div></td>`;
      }).join("");
      rows.push(`<tr><td class="mono">${esc(task.id)}</td><td>${esc(task.title || "")}</td>${cells}</tr>`);
    }
  }
  host.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>task</th><th>title</th>${agents.map((a) => `<th class="mono">${esc(a)}</th>`).join("")}</tr></thead>
    <tbody>${rows.join("")}</tbody></table></div>`;
}

function renderRuns(runs) {
  const host = document.getElementById("run-list");
  if (!runs.length) {
    host.innerHTML = `<div class="empty">No measurements yet.</div>`;
    return;
  }
  const items = [...runs].reverse().slice(0, 200).map((run) => {
    const usage = run.usage
      ? `in ${fmtNumber(run.usage.input_tokens)} · out ${fmtNumber(run.usage.output_tokens)} · tools ${fmtNumber(run.usage.tool_calls)}`
      : "—";
    return `<details class="run">
      <summary>
        ${badge(run.status)}
        <span class="mono">${esc(run.agent)} / ${esc(run.task)}</span>
        <span class="meta">${esc(run.model || "default")}</span>
        <span class="meta">${fmtDuration(run.duration_seconds)}</span>
        <span class="meta">${esc((run.timestamp || "").replace("T", " ").replace("Z", ""))}</span>
      </summary>
      <div class="body">
        <dl>
          <dt>track</dt><dd>${esc(run.track || "general")}</dd>
          <dt>status</dt><dd>${esc(run.status)}</dd>
          <dt>check exit</dt><dd>${esc(run.check_exit ?? "—")}</dd>
          <dt>adapter exit</dt><dd>${esc(run.adapter_exit ?? "—")}</dd>
          <dt>turn</dt><dd>${fmtDuration(run.duration_seconds)} (check ${fmtDuration(run.check_duration_seconds)})</dd>
          <dt>usage</dt><dd>${usage}</dd>
          <dt>reason</dt><dd>${esc(run.reason || "—")}</dd>
          <dt>run id</dt><dd>${esc(run.run_id || "—")}${run.attempt > 1 ? ` · attempt ${esc(run.attempt)}` : ""}</dd>
        </dl>
      </div>
    </details>`;
  }).join("");
  host.innerHTML = items;
}

main();
