/* Сайт стенда: рисует results/results.json как он есть.
   Не считает вердиктов, не прячет незмеренные прогоны, не выдаёт
   отсутствующее число за ноль. */

const STATUS_CLASS = {
  passed: "passed",
  failed: "failed",
  timeout: "timeout",
  blocked: "blocked",
  error: "error",
  skipped: "na",
  "not-available": "na",
};

const STATUS_RU = {
  passed: "прошёл",
  failed: "провал",
  timeout: "таймаут",
  blocked: "провайдер",
  error: "сбой",
  skipped: "пропуск",
  "not-available": "нет в системе",
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function badge(status) {
  const cls = STATUS_CLASS[status] ?? "none";
  const label = STATUS_RU[status] ?? status;
  return `<span class="badge ${cls}" title="${esc(status)}">${esc(label)}</span>`;
}

function fmtDuration(seconds) {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds.toFixed(1)} с`;
  return `${Math.floor(seconds / 60)} мин ${Math.round(seconds % 60)} с`;
}

function fmtNumber(value) {
  return value == null ? "—" : String(value);
}

function fmtWhen(iso) {
  return iso ? iso.replace("T", " ").replace("Z", " UTC") : "—";
}

function fmtBytes(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} Б`;
  return `${(bytes / 1024).toFixed(1)} КБ`;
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
    root.innerHTML = `<div class="error-box">results/results.json не загрузился: ${esc(err.message)}</div>`;
    return;
  }

  const summary = data.summary || {};
  const runs = Array.isArray(data.runs) ? data.runs : [];
  const agents = (summary.agents || []).map((a) => a.agent);

  root.innerHTML =
    metric("агенты", agents.length || "—", agents.join(" · ") || "прогонов нет") +
    metric("задачи", summary.tasks ?? "—", "треки emacs + general") +
    metric("измерений", summary.records ?? 0, "всего записано") +
    metric("последний прогон", summary.last_run ? summary.last_run.slice(0, 10) : "—",
           fmtWhen(summary.last_run).slice(11));

  // Разделы изолированы: поломка одного не должна прятать остальные.
  // Раздел, который не отрисовался, обязан сказать об этом, а не исчезнуть.
  const sections = [
    ["agent-table", () => renderAgents(summary.agents || [])],
    ["matrix-table", () => renderMatrix(runs, agents)],
    ["run-list", () => renderRuns(runs)],
  ];
  for (const [hostId, render] of sections) {
    try {
      render();
    } catch (err) {
      const message = esc((err && err.message) || String(err));
      document.getElementById(hostId).innerHTML =
        `<div class="error-box">Раздел не отрисовался: ${message}</div>`;
      if (typeof console !== "undefined" && console.error) console.error(err);
    }
  }
  document.getElementById("footer-note").textContent =
    `обновлено ${fmtWhen(data.generated_at)} · измерений: ${summary.records ?? 0} · порогов не объявлено`;
}

function renderAgents(agents) {
  const host = document.getElementById("agent-table");
  if (!agents.length) {
    host.innerHTML = `<div class="empty">Ни один агент ещё не измерен.</div>`;
    return;
  }
  const rows = agents.map((a) => {
    const rate = a.pass_rate == null ? "—" : `${Math.round(a.pass_rate * 100)}%`;
    return `<tr>
      <td class="mono">${esc(a.agent)}</td>
      <td>${esc((a.models || []).join(", ") || "—")}</td>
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
      <th>агент</th><th>модель</th>
      <th class="num">измерено</th><th class="num">прошло</th><th class="num">провалов</th>
      <th class="num">таймаутов</th><th class="num">провайдер</th><th class="num">сбоев</th>
      <th class="num">нет в системе</th><th class="num">доля проходов</th>
    </tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">доля проходов = прошло / (прошло + провалов); таймаут, провайдер и сбой в неё не входят — агент в этих прогонах не измерялся.</p>`;
}

function renderMatrix(runs, agents) {
  const host = document.getElementById("matrix-table");
  if (!runs.length) {
    host.innerHTML = `<div class="empty">Прогонов ещё нет: <code>./bin/agent-bench run</code> и <code>aggregate</code>.</div>`;
    return;
  }
  const latest = new Map();
  for (const run of runs) {
    latest.set(`${run.agent}\u0000${run.task}`, run); // прогон идёт от старых к новым
  }
  // Задачи собираются из прогонов: у записи прогона поле task, а не id.
  const tasks = new Map();
  for (const run of runs) {
    if (!tasks.has(run.task)) {
      tasks.set(run.task, { id: run.task, track: run.track, title: run.title });
    }
  }
  const sorted = [...tasks.values()].sort(
    (a, b) => (a.track ?? "").localeCompare(b.track ?? "") || a.id.localeCompare(b.id)
  );
  const tracks = [...new Set(sorted.map((t) => t.track ?? "general"))];

  const trackName = { emacs: "трек emacs — домашняя среда Yeah", general: "трек general — нейтральные задачи" };
  const rows = [];
  for (const track of tracks) {
    rows.push(`<tr class="track"><td colspan="${agents.length + 1}">${esc(trackName[track] ?? track)}</td></tr>`);
    for (const task of sorted.filter((t) => (t.track ?? "general") === track)) {
      const cells = agents.map((agent) => {
        const run = latest.get(`${agent}\u0000${task.id}`);
        if (!run) return `<td><span class="badge none">нет прогона</span></td>`;
        return `<td><div class="cell"><div class="line">${badge(run.status)}<span class="meta">${fmtDuration(run.duration_seconds)}</span></div></div></td>`;
      }).join("");
      rows.push(`<tr><td class="task-cell"><div class="id">${esc(task.id)}</div><div class="title">${esc(task.title || "")}</div></td>${cells}</tr>`);
    }
  }
  host.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>задача</th>${agents.map((a) => `<th class="mono">${esc(a)}</th>`).join("")}</tr></thead>
    <tbody>${rows.join("")}</tbody></table></div>`;
}

function renderRuns(runs) {
  const host = document.getElementById("run-list");
  if (!runs.length) {
    host.innerHTML = `<div class="empty">Прогонов ещё нет.</div>`;
    return;
  }
  const items = [...runs].reverse().slice(0, 300).map((run) => {
    const usage = run.usage
      ? `вход ${fmtNumber(run.usage.input_tokens)} · выход ${fmtNumber(run.usage.output_tokens)} · инструменты ${fmtNumber(run.usage.tool_calls)}`
      : "—";
    const log = run.log || null;
    const logCell = log
      ? `<a href="${esc(log.path)}" target="_blank" rel="noopener">файл ${fmtBytes(log.bytes)}${log.truncated ? " (обрезан)" : ""}</a>` +
        ` · <button type="button" class="log-toggle" data-log="${esc(log.path)}">показать здесь</button>` +
        `<pre class="log-view" hidden></pre>`
      : "—";
    return `<details class="run">
      <summary>
        ${badge(run.status)}
        <span class="mono">${esc(run.agent)} / ${esc(run.task)}</span>
        <span class="meta">${fmtDuration(run.duration_seconds)}</span>
        <span class="meta">${esc((run.timestamp || "").replace("T", " ").replace("Z", ""))} UTC</span>
      </summary>
      <div class="body">
        <dl>
          <dt>трек</dt><dd>${esc(run.track || "general")}</dd>
          <dt>статус</dt><dd>${esc(run.status)}</dd>
          <dt>модель</dt><dd>${esc(run.model || "default")}</dd>
          <dt>код проверки</dt><dd>${esc(run.check_exit ?? "—")}</dd>
          <dt>код адаптера</dt><dd>${esc(run.adapter_exit ?? "—")}</dd>
          <dt>время</dt><dd>${fmtDuration(run.duration_seconds)} (проверка ${fmtDuration(run.check_duration_seconds)})</dd>
          <dt>стоимость</dt><dd>${usage}</dd>
          <dt>лог агента</dt><dd class="log-cell">${logCell}</dd>
          <dt>причина</dt><dd>${esc(run.reason || "—")}</dd>
          <dt>id прогона</dt><dd>${esc(run.run_id || "—")}${run.attempt > 1 ? ` · попытка ${esc(run.attempt)}` : ""}</dd>
        </dl>
      </div>
    </details>`;
  }).join("");
  host.innerHTML = items;
  attachLogViewers(host);
}

function attachLogViewers(host) {
  for (const button of host.querySelectorAll("button.log-toggle")) {
    button.addEventListener("click", async () => {
      const pre = button.closest("dd").querySelector("pre.log-view");
      if (!pre) return;
      if (!pre.hidden && pre.textContent) {
        pre.hidden = true;
        button.textContent = "показать здесь";
        return;
      }
      if (pre.dataset.loaded === "1") {
        pre.hidden = false;
        button.textContent = "спрятать";
        return;
      }
      button.disabled = true;
      button.textContent = "загружаю…";
      try {
        const response = await fetch(btn_path(button));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        pre.textContent = await response.text();
        pre.dataset.loaded = "1";
        pre.hidden = false;
        button.textContent = "спрятать";
      } catch (err) {
        pre.textContent = `лог не загрузился: ${err.message}`;
        pre.hidden = false;
        button.textContent = "показать здесь";
      } finally {
        button.disabled = false;
      }
    });
  }
}

function btn_path(button) {
  return button.dataset.log || "";
}

main();
