/* Просмотрщик логов агента: разбирает журнал Yeah и транскрипт Codex
   на события «запрос → ответ → вызов → результат», служебное сворачивает.
   Pi и неопознанные форматы показываются как plain text — честно, без
   выдуманной структуры. Открывается поверх страницы, из матрицы и из
   журнала прогонов, общую вёрстку не двигает. */

const LOG_SERVICE_KINDS = new Set([
  "service", "usage", "permission", "reasoning", "nudge", "meta",
]);

function parseJsonl(text) {
  const lines = text.split("\n").filter((line) => line.trim());
  const records = [];
  let ok = 0;
  for (const line of lines) {
    try {
      records.push(JSON.parse(line));
      ok += 1;
    } catch {
      records.push(null);
    }
  }
  return { records, ok, total: lines.length };
}

function detectLogFormat(text) {
  const { records, ok, total } = parseJsonl(text);
  if (total && ok / total >= 0.6) {
    const types = new Set(records.filter(Boolean).map((r) => r.type));
    if (types.has("user-message") || types.has("assistant-message") ||
        types.has("tool-request")) return { format: "yeah", records };
    if (types.has("item.completed") || types.has("thread.started") ||
        types.has("turn.started")) return { format: "codex", records };
  }
  return { format: "plain", records: [] };
}

function ev(kind, icon, title, body, meta, service) {
  return { kind, icon, title, body: body == null ? "" : String(body), meta, service: !!service };
}

function yeahEvents(records) {
  const events = [];
  for (const r of records.filter(Boolean)) {
    switch (r.type) {
      case "user-message":
        events.push(ev("user", "💬", "Запрос", r.payload, null, false));
        break;
      case "assistant-message":
        events.push(ev("assistant", "🤖", "Ответ", r.payload, null, false));
        break;
      case "tool-request":
        events.push(ev("tool", "🔧", `Вызов: ${r.tool || "?"}`, r.args || "",
                       r.kind || null, false));
        break;
      case "tool-end": {
        const body = (r.payload === "" || r.payload == null) ? "(пусто)" : r.payload;
        events.push(ev("result", "📤", "Результат инструмента", body, null, false));
        break;
      }
      case "error":
        events.push(ev("error", "⚠️", "Ошибка", r.payload, null, false));
        break;
      case "unfinished":
        events.push(ev("error", "⚠️", "Прогон не завершился", r.payload, null, false));
        break;
      case "finish":
        events.push(ev("finish", "✅", "Завершение", r.payload, null, false));
        break;
      case "usage":
        events.push(ev("usage", "🔢", "Токены",
                       `вход ${r.input ?? "—"} · выход ${r.output ?? "—"}`, null, true));
        break;
      case "permission-request":
        events.push(ev("permission", "🔑", "Запрос разрешения", r.payload, null, true));
        break;
      case "permission-decision":
        events.push(ev("permission", "🔑", "Решение", r.payload, null, true));
        break;
      case "nudge":
        events.push(ev("nudge", "🔁", "Подталкивание", r.payload, null, true));
        break;
      case "reasoning":
        events.push(ev("reasoning", "🧠", "Размышления", r.payload, null, true));
        break;
      default:
        events.push(ev("meta", "·", r.type, r.payload != null ? String(r.payload) : "", null, true));
    }
  }
  return events;
}

function codexEvents(records) {
  const events = [];
  for (const r of records.filter(Boolean)) {
    if (r.type === "item.completed" && r.item) {
      const item = r.item;
      if (item.type === "agent_message") {
        events.push(ev("assistant", "🤖", "Ответ", item.text, null, false));
      } else if (item.type === "command_execution") {
        const output = (item.aggregated_output || "").trim();
        const body = `$ ${item.command || ""}` + (output ? `\n${output}` : "\n(вывода нет)");
        events.push(ev("tool", "🔧", "Команда", body,
                       `exit ${item.exit_code ?? "—"}`, false));
      } else if (item.type === "reasoning") {
        events.push(ev("reasoning", "🧠", "Размышления",
                       item.summary || item.text || "", null, true));
      } else {
        const copy = Object.assign({}, item);
        delete copy.id;
        events.push(ev("meta", "·", item.type || "событие",
                       JSON.stringify(copy, null, 1), null, true));
      }
    } else if (r.type === "turn.completed" && r.usage) {
      events.push(ev("usage", "🔢", "Токены",
                     `вход ${r.usage.input_tokens ?? "—"} · выход ${r.usage.output_tokens ?? "—"}` +
                     (r.usage.cached_input_tokens ? ` · из кэша ${r.usage.cached_input_tokens}` : ""),
                     null, true));
    } else if (r.type === "error" || r.type === "turn.failed") {
      events.push(ev("error", "⚠️", "Ошибка", r.message || JSON.stringify(r), null, false));
    } else {
      events.push(ev("meta", "·", r.type, "", null, true));
    }
  }
  return events;
}

function parseLog(text) {
  const { format, records } = detectLogFormat(text);
  if (format === "yeah") return { format, events: yeahEvents(records) };
  if (format === "codex") return { format, events: codexEvents(records) };
  return { format: "plain", events: [] };
}

function renderEventBody(event) {
  const isCode = event.kind === "tool" || event.kind === "result" ||
                 event.kind === "reasoning" || event.formatCode;
  const text = event.body && event.body.length ? event.body : "(пусто)";
  const long = text.length > 700;
  const inner = isCode
    ? `<pre class="ev-pre">${esc(text)}</pre>`
    : `<div class="ev-text">${esc(text)}</div>`;
  if (!long) return inner;
  return `<div class="ev-collapse-wrap"><div class="ev-collapse">${inner}</div>` +
    `<button type="button" class="ev-expand">показать целиком (${text.length} символов)</button></div>`;
}

function renderLogContent(parsed, showService) {
  if (parsed.format === "plain") {
    return `<p class="note">Этот лог не структурирован (транскрипт Pi) — показываю как есть.</p>` +
      `<pre class="ev-pre plain">${esc(parsed.rawText)}</pre>`;
  }
  const rows = [];
  let serviceCount = 0;
  for (const event of parsed.events) {
    if (event.service && !showService) { serviceCount += 1; continue; }
    rows.push(`<div class="ev ev-${event.kind}">
      <div class="ev-icon" title="${esc(event.kind)}">${event.icon}</div>
      <div class="ev-main">
        <div class="ev-head"><span class="ev-title">${esc(event.title)}</span>` +
          (event.meta ? `<span class="ev-meta">${esc(event.meta)}</span>` : "") +
        `</div>
        ${renderEventBody(event)}
      </div>
    </div>`);
  }
  const note = serviceCount
    ? `<p class="note">скрыто служебных событий: ${serviceCount} — включите переключатель выше</p>`
    : "";
  return note + (rows.join("") || `<p class="note">событий нет</p>`);
}

function ensureLogModal() {
  let backdrop = document.getElementById("log-modal-backdrop");
  if (backdrop) return backdrop;
  backdrop = document.createElement("div");
  backdrop.id = "log-modal-backdrop";
  // Стили стоят на классе: без него подложка — голый div в конце страницы.
  backdrop.className = "log-modal-backdrop";
  backdrop.hidden = true;
  backdrop.innerHTML = `
    <div class="log-modal" role="dialog" aria-modal="true">
      <header class="log-modal-head">
        <div class="log-modal-title" id="log-modal-title"></div>
        <div class="log-modal-actions">
          <a id="log-modal-file" href="#" target="_blank" rel="noopener">файл</a>
          <button type="button" id="log-modal-close" aria-label="закрыть">✕</button>
        </div>
      </header>
      <div class="log-modal-meta" id="log-modal-meta"></div>
      <div class="log-modal-toolbar" id="log-modal-toolbar">
        <label><input type="checkbox" id="log-modal-service"> служебные события
        (разрешения, размышления, токены)</label>
      </div>
      <div class="log-modal-body" id="log-modal-body"></div>
    </div>`;
  document.body.appendChild(backdrop);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeLogModal();
  });
  backdrop.querySelector("#log-modal-close").addEventListener("click", closeLogModal);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !backdrop.hidden) closeLogModal();
  });
  backdrop.querySelector("#log-modal-service").addEventListener("change", () => {
    if (backdrop.dataset.parsed) {
      const parsed = JSON.parse(backdrop.dataset.parsed);
      drawLogEvents(parsed, backdrop.querySelector("#log-modal-service").checked);
    }
  });
  backdrop.addEventListener("click", (event) => {
    const button = event.target.closest(".ev-expand");
    if (!button) return;
    const wrap = button.closest(".ev-collapse-wrap");
    wrap.classList.toggle("expanded");
    button.textContent = wrap.classList.contains("expanded")
      ? "свернуть" : "показать целиком";
  });
  return backdrop;
}

function drawLogEvents(parsed, showService) {
  const backdrop = ensureLogModal();
  backdrop.dataset.parsed = JSON.stringify(parsed);
  document.getElementById("log-modal-body").innerHTML =
    renderLogContent(parsed, showService);
}

function closeLogModal() {
  const backdrop = document.getElementById("log-modal-backdrop");
  if (backdrop) backdrop.hidden = true;
  document.documentElement.style.overflow = "";
}

async function openLogModal(run) {
  const backdrop = ensureLogModal();
  const title = document.getElementById("log-modal-title");
  const meta = document.getElementById("log-modal-meta");
  const fileLink = document.getElementById("log-modal-file");
  const body = document.getElementById("log-modal-body");
  backdrop.dataset.parsed = "";
  backdrop.hidden = false;
  // Страница под модалкой не прокручивается: прокрутка живёт в логе.
  document.documentElement.style.overflow = "hidden";
  title.innerHTML = `<span class="mono">${esc(run.agent)}</span> / <span class="mono">${esc(run.task)}</span> ${badge(run.status)}`;
  meta.textContent = [
    run.model || "default",
    fmtDuration(run.duration_seconds),
    fmtWhen(run.timestamp),
    run.log && run.log.source === "journal" ? "журнал сессии" : "транскрипт",
  ].filter(Boolean).join(" · ");
  if (run.log && run.log.path) {
    fileLink.href = run.log.path;
    fileLink.hidden = false;
  } else {
    fileLink.hidden = true;
  }
  if (!run.log || !run.log.path) {
    body.innerHTML = `<div class="empty">У этого прогона лога нет: агент был остановлен до записи чего-либо.</div>`;
    document.getElementById("log-modal-close").focus();
    return;
  }
  body.innerHTML = `<p class="note">загружаю ${esc(run.log.path)}…</p>`;
  try {
    const response = await fetch(run.log.path);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    const parsed = parseLog(text);
    parsed.rawText = text;
    const service = document.getElementById("log-modal-service").checked;
    drawLogEvents(parsed, service);
  } catch (err) {
    body.innerHTML = `<div class="error-box">лог не загрузился: ${esc(err.message)}</div>`;
  } finally {
    body.scrollTop = 0;
    document.getElementById("log-modal-close").focus();
  }
}
