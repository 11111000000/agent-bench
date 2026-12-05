/* The site of the stand: it renders results/results.json inside an Emacs
   frame. It never computes a verdict, never hides a run that was never
   measured, and never turns an absent number into a zero. */

const STATUS_CLASS = {
  passed: "passed",
  failed: "failed",
  timeout: "timeout",
  blocked: "blocked",
  error: "error",
  skipped: "na",
  "not-available": "na",
};

const STATUS_TEXT = {
  passed: "passed",
  failed: "failed",
  timeout: "timeout",
  blocked: "blocked",
  error: "error",
  skipped: "skipped",
  "not-available": "n/a",
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function badge(status) {
  const cls = STATUS_CLASS[status] ?? "none";
  const text = STATUS_TEXT[status] ?? status;
  return `<span class="status-badge ${cls}">${esc(text)}</span>`;
}

function fmtDuration(seconds) {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.round(seconds % 60)}s`;
}

function fmtNumber(value) {
  return value == null ? "—" : String(value);
}

function fmtWhen(iso) {
  return iso ? iso.replace("T", " ").replace("Z", " UTC") : "—";
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

/* The theme toggle of the menu bar: the same frame, the other faces. */
document.getElementById("theme-toggle").addEventListener("click", () => {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  try { window.localStorage.setItem("agent-bench-theme", next); } catch (e) {}
});

/* The mode line follows the visible section. */
const sectionNames = { results: "*results*", tasks: "*tasks*", method: "*method*" };
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      const name = sectionNames[entry.target.id];
      if (name) {
        document.getElementById("ml-name").textContent = name;
        for (const tab of document.querySelectorAll(".tab-bar .tab")) {
          const isCurrent = tab.getAttribute("href") === `#${entry.target.id}`;
          tab.classList.toggle("tab--current", isCurrent);
          if (isCurrent) tab.setAttribute("aria-selected", "true");
          else tab.removeAttribute("aria-selected");
        }
      }
    }
  }
}, { rootMargin: "-40% 0px -55% 0px" });
document.querySelectorAll("main section").forEach((s) => observer.observe(s));

async function main() {
  const summaryHost = document.getElementById("summary");
  let data, manifest;
  try {
    data = await fetchJson("results/results.json");
  } catch (err) {
    summaryHost.innerHTML = `<div class="error-box">results/results.json could not be loaded: ${esc(err.message)}</div>`;
    return;
  }
  try { manifest = await fetchJson("results/manifest.json"); } catch (e) { manifest = null; }

  const summary = data.summary || {};
  const runs = Array.isArray(data.runs) ? data.runs : [];
  const agents = (summary.agents || []).map((a) => a.agent);
  const tasks = manifest && Array.isArray(manifest.tasks)
    ? manifest.tasks
    : [...new Map(runs.map((r) => [r.task, { id: r.task, track: r.track, title: r.title }])).values()];

  document.getElementById("summary").innerHTML =
    card("Agents", agents.length || "—", agents.join(", ") || "no runs yet") +
    card("Tasks", tasks.length || summary.tasks || "—", tracks(tasks)) +
    card("Measurements", summary.records ?? 0, "recorded runs") +
    card("Last run", summary.last_run ? summary.last_run.slice(0, 10) : "—", fmtWhen(summary.last_run));

  document.getElementById("ml-counts").textContent =
    `${tasks.length} tasks · ${runs.length} records`;
  document.getElementById("ml-updated").textContent =
    summary.last_run ? summary.last_run.slice(0, 16).replace("T", " ") : "";
  document.getElementById("footer-note")?.remove?.();

  renderAgents(summary.agents || []);
  renderMatrix(runs, agents, tasks);
  renderRuns(runs);
  renderTasks(tasks, runs, agents);
}

function card(label, value, sub) {
  return `<div class="status-card"><div class="label">${esc(label)}</div>` +
    `<div class="value">${esc(value)}</div>` +
    (sub ? `<div class="sub">${esc(sub)}</div>` : "") + `</div>`;
}

function tracks(tasks) {
  const seen = [...new Set(tasks.map((t) => t.track || "general"))];
  return seen.join(" + ") + " tracks";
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
      <td class="num"><strong>${esc(rate)}</strong></td>
    </tr>`;
  }).join("");
  host.innerHTML = `<div class="table-wrap"><table>
    <thead><tr>
      <th>agent</th><th>models</th><th class="num">measured</th>
      <th class="num">passed</th><th class="num">failed</th><th class="num">timeout</th>
      <th class="num">blocked</th><th class="num">error</th><th class="num">pass rate</th>
    </tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">pass rate = passed / (passed + failed); timeout, blocked and error are excluded on purpose.</p>`;
}

function renderMatrix(runs, agents, tasks) {
  const host = document.getElementById("matrix-table");
  if (!runs.length) {
    host.innerHTML = `<div class="empty">No measurements yet. Run <code>./bin/agent-bench run</code> and <code>./bin/agent-bench aggregate</code>.</div>`;
    return;
  }
  const latest = new Map();
  for (const run of runs) latest.set(`${run.agent}\u0000${run.task}`, run); // runs are sorted oldest → newest
  const tracksOrder = [...new Set(tasks.map((t) => t.track || "general"))];

  const rows = [];
  for (const track of tracksOrder) {
    rows.push(`<tr class="track"><td colspan="${agents.length + 1}">${esc(track)} track</td></tr>`);
    for (const task of tasks.filter((t) => (t.track || "general") === track)) {
      const cells = agents.map((agent) => {
        const run = latest.get(`${agent}\u0000${task.id}`);
        if (!run) return `<td><span class="status-badge none">no run</span></td>`;
        const meta = `${fmtDuration(run.duration_seconds)} · ${esc((run.model || "default").split("/").pop())}`;
        return `<td><div class="cell">${badge(run.status)}<span class="meta">${meta}</span></div></td>`;
      }).join("");
      rows.push(`<tr><td class="mono">${esc(task.id)}</td>${cells}</tr>`);
    }
  }
  host.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>task</th>${agents.map((a) => `<th class="mono">${esc(a)}</th>`).join("")}</tr></thead>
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
        <span>${esc(run.model || "default")}</span>
        <span>${fmtDuration(run.duration_seconds)}</span>
        <span>${esc((run.timestamp || "").replace("T", " ").replace("Z", ""))}</span>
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

function renderTasks(tasks, runs, agents) {
  const host = document.getElementById("task-table");
  const latest = new Map();
  for (const run of runs) latest.set(`${run.agent}\u0000${run.task}`, run);
  const tracksOrder = [...new Set(tasks.map((t) => t.track || "general"))];

  const rows = [];
  for (const track of tracksOrder) {
    rows.push(`<tr class="track"><td colspan="2">${esc(track)} track</td></tr>`);
    for (const task of tasks.filter((t) => (t.track || "general") === track)) {
      const who = agents
        .filter((a) => latest.has(`${a}\u0000${task.id}`))
        .join(", ");
      rows.push(`<tr>
        <td class="mono">${esc(task.id)}</td>
        <td>${esc(task.title || "")}</td>
      </tr>`);
    }
  }
  host.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>task</th><th>what it asks for</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table></div>
    <p class="note">Each task is one directory: a prompt, a <code>setup/</code>, and a <code>check.sh</code> that judges the workspace. Sources live in <a href="https://github.com/11111000000/agent-bench/tree/main/tasks">tasks/</a> of the repository.</p>`;
}

main();
