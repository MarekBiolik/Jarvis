/** Sessions ledger from GET /api/sessions (host-provided AI credits). */
import { formatCredits, sumCredits } from "./lib/credits.js";

const SCOPE_LABELS = { tracked: "Tracked", other: "Other" };
const FILTER_KEYS = ["project", "status", "task", "phase", "model", "creditsOnly", "advancedOpen", "q", "groupBy",
  "selectedSessionId"];

function filterDefaults(scope) {
  return {
    project: "all", status: "all", task: "all", phase: "all", model: "all", creditsOnly: false,
    advancedOpen: false, q: "", groupBy: scope === "other" ? "none" : "task", selectedSessionId: null,
  };
}

const savedFilters = {};

const state = {
  scope: "tracked",
  scopes: null,
  requestId: 0,
  project: "all",
  status: "all",
  task: "all",
  phase: "all",
  model: "all",
  creditsOnly: false,
  advancedOpen: false,
  q: "",
  groupBy: "task",
  selectedSessionId: null,
  payload: null,
  error: null,
  loading: false,
  collecting: false,
  collectError: null,
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function isOther() {
  return state.scope === "other";
}

function sessionsList() {
  return state.payload?.sessions ?? [];
}

function values(session, field) {
  const found = (session.associations ?? []).map((item) => item[field]).filter(Boolean);
  if (field === "project" && session.project?.label) found.push(session.project.label);
  return [...new Set(found)].sort((a, b) => a.localeCompare(b));
}

function label(session, field) {
  return values(session, field).join(", ") || "Unknown";
}

function filteredSessions() {
  const q = state.q.trim().toLowerCase();
  return sessionsList().filter((s) => {
    if (!isOther() && state.project !== "all") {
      const selectedLabel = projectOptions().find(([id]) => id === state.project)?.[1];
      const matchesId = s.project?.id === state.project;
      const matchesLabel =
        values(s, "project").includes(state.project) ||
        (selectedLabel != null && values(s, "project").includes(selectedLabel));
      const matchesNone =
        state.project === "none" && !s.project && !values(s, "project").length;
      if (!matchesId && !matchesLabel && !matchesNone) return false;
    }
    if (!isOther() && state.status !== "all" && s.status !== state.status) return false;
    if (!isOther() && state.phase !== "all" && !values(s, "phase").includes(state.phase)) return false;
    if (!isOther() && state.task !== "all") {
      const tasks = (s.associations ?? []).map((a) => a.task);
      if (!tasks.includes(state.task)) return false;
    }
    if (state.model !== "all") {
      const models = (s.models ?? []).map((m) => m.model);
      if (!models.includes(state.model)) return false;
    }
    if (state.creditsOnly && (s.credits?.value == null || Number(s.credits.value) <= 0)) {
      return false;
    }
    if (!q) return true;
    if (isOther()) {
      const hay = `${s.title ?? ""} ${s.id} ${s.repository ?? ""}`.toLowerCase();
      return hay.includes(q);
    }
    const hay = `${s.title ?? ""} ${s.id} ${s.repository ?? ""} ${values(s, "project").join(" ")} ${(s.associations ?? [])
      .map((a) => `${a.task ?? ""} ${a.phase ?? ""} ${a.subtask ?? ""} ${a.project ?? ""}`)
      .join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
}

function projectOptions() {
  const ids = new Map();
  for (const s of sessionsList()) {
    if (s.project?.id) ids.set(s.project.id, s.project.label ?? s.project.id);
    for (const project of values(s, "project")) {
      if (project !== s.project?.label) ids.set(project, project);
    }
    if (!s.project && !values(s, "project").length) ids.set("none", "Unknown");
  }
  return [...ids.entries()];
}

function when(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : date.toLocaleString();
}

function renderCredits(credits) {
  const f = formatCredits(credits?.value, { partial: credits?.partial });
  const partial = f.partial
    ? ` <span class="credits-partial" title="${escapeHtml(f.title)}">${escapeHtml(f.label)}</span>`
    : "";
  return `<span title="${escapeHtml(f.title || "")}">${escapeHtml(f.text)}</span>${partial}`;
}

function renderScopeTabs() {
  if (!state.scopes?.includes("other")) return "";
  return `<div class="seg sessions-scope" role="tablist" aria-label="Session group">
    ${["tracked", "other"].map((scope) => {
      const selected = state.scope === scope;
      return `<button type="button" role="tab" data-scope="${scope}" class="${selected ? "on" : ""}"
        aria-selected="${selected}" tabindex="${selected ? 0 : -1}" aria-controls="ledger-main">${SCOPE_LABELS[scope]}</button>`;
    }).join("")}
  </div>`;
}

function modelOptions() {
  return [
    ...new Set(sessionsList().flatMap((s) => (s.models ?? []).map((m) => m.model).filter(Boolean))),
  ];
}

function renderOtherToolbar(toolbar, rows) {
  toolbar.innerHTML = `
    ${renderScopeTabs()}
    <label>Search <input type="search" data-filter="q" placeholder="session / repository" value="${escapeHtml(state.q)}"></label>
    <label>Model
      <select data-filter="model">
        <option value="all">all</option>
        ${modelOptions().map((m) => `<option value="${escapeHtml(m)}" ${state.model === m ? "selected" : ""}>${escapeHtml(m)}</option>`).join("")}
      </select>
    </label>
    <label class="chk"><input type="checkbox" data-filter="creditsOnly" ${state.creditsOnly ? "checked" : ""}> only with credits</label>
    <div class="toolbar-trail">
      <p class="count" data-sessions-count title="Local Copilot sessions without a Jarvis or Brain link">${rows.length} sessions</p>
    </div>
  `;
}

function renderToolbar(rows) {
  const toolbar = document.getElementById("toolbar");
  if (!toolbar) return;
  const tabFocused = Boolean(document.activeElement?.closest?.("#toolbar [data-scope]"));
  renderToolbarContent(toolbar, rows);
  if (tabFocused) toolbar.querySelector(`[data-scope="${state.scope}"]`)?.focus();
}

function renderToolbarContent(toolbar, rows) {
  if (isOther()) {
    renderOtherToolbar(toolbar, rows);
    return;
  }
  const projects = projectOptions()
    .map(
      ([id, label]) =>
        `<option value="${escapeHtml(id)}" ${state.project === id ? "selected" : ""}>${escapeHtml(label)}</option>`,
    )
    .join("");
  const statuses = [...new Set(sessionsList().map((s) => s.status).filter(Boolean))];
  const tasks = [
    ...new Set(
      sessionsList().flatMap((s) => (s.associations ?? []).map((a) => a.task).filter(Boolean)),
    ),
  ];
  const models = modelOptions();
  toolbar.innerHTML = `
    ${renderScopeTabs()}
    <label>Project
      <select data-filter="project">
        <option value="all">all</option>${projects}
      </select>
    </label>
    <label>Phase
      <select data-filter="phase">
        <option value="all">all</option>
        ${[...new Set(sessionsList().flatMap((s) => values(s, "phase")))].sort().map((p) => `<option value="${escapeHtml(p)}" ${state.phase === p ? "selected" : ""}>${escapeHtml(p)}</option>`).join("")}
      </select>
    </label>
    <label>Recorded status
      <select data-filter="status">
        <option value="all">all</option>
        ${statuses.map((s) => `<option value="${escapeHtml(s)}" ${state.status === s ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}
      </select>
    </label>
    <label>Search <input type="search" data-filter="q" placeholder="task / session / repository" value="${escapeHtml(state.q)}"></label>
    <div class="seg" role="group" aria-label="Group by">
      ${["project", "task", "phase", "none"].map((group) =>
        `<button type="button" data-group="${group}" class="${state.groupBy === group ? "on" : ""}" aria-pressed="${state.groupBy === group}">${group}</button>`).join("")}
    </div>
    <div class="toolbar-trail">
      <button type="button" class="advanced-toggle" data-advanced-toggle aria-expanded="${state.advancedOpen}" aria-controls="sessions-advanced-filters">More filters</button>
      <p class="count" data-sessions-count title="Status is last recorded, not live">${rows.length} sessions</p>
    </div>
    <div class="advanced-filters" id="sessions-advanced-filters" ${state.advancedOpen ? "" : "hidden"}>
      <label>Task
        <select data-filter="task">
          <option value="all">all</option>
          ${tasks.map((t) => `<option value="${escapeHtml(t)}" ${state.task === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
        </select>
      </label>
      <label>Model
        <select data-filter="model">
          <option value="all">all</option>
          ${models.map((m) => `<option value="${escapeHtml(m)}" ${state.model === m ? "selected" : ""}>${escapeHtml(m)}</option>`).join("")}
        </select>
      </label>
      <label class="chk"><input type="checkbox" data-filter="creditsOnly" ${state.creditsOnly ? "checked" : ""}> only with credits</label>
    </div>
  `;
}

function groupKey(session) {
  if (["task", "project", "phase"].includes(state.groupBy)) return label(session, state.groupBy);
  return "Sessions";
}

function renderTable(rows) {
  const main = document.getElementById("ledger-main");
  if (!main) return;
  if (state.loading) {
    main.innerHTML = `<p class="sub">Loading sessions…</p>`;
    return;
  }
  if (state.error) {
    main.innerHTML = `<p class="sub" role="alert">${escapeHtml(state.error)}</p>
      <button type="button" data-sessions-retry>Retry</button>`;
    return;
  }
  const warnings = state.payload?.warnings?.length
    ? `<details class="sessions-warnings"><summary>${state.payload.warnings.length} source warning(s)</summary>
        <ul>${state.payload.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
       </details>`
    : "";
  const archived = Object.hasOwn(state.payload ?? {}, "collectedAt");
  const collectedAt = state.payload?.collectedAt ? new Date(state.payload.collectedAt) : null;
  const freshness = collectedAt && !Number.isNaN(collectedAt.valueOf())
    ? `Last collected: ${escapeHtml(collectedAt.toLocaleString())}` : "Not collected yet";
  const collection = archived ? `<div class="ledger-detail-actions">
      <span>${freshness}</span>
      <button type="button" data-analytics-collect ${state.collecting ? "disabled" : ""}>${state.collecting ? "Collecting…" : "Collect now"}</button>
      ${state.collectError ? `<span role="alert">${escapeHtml(state.collectError)}</span>` : ""}
    </div>` : "";

  const columns = isOther()
    ? ["Session", "Repository", "Started", "Last recorded", "Model", "AI credits"]
    : ["Project", "Task", "Phase", "Subtask", "Recorded status", "Session", "Model", "AI credits"];
  const groups = new Map();
  for (const s of rows) {
    const key = groupKey(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }

  const blocks = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, list]) => {
      const sum = sumCredits(list.map((s) => s.credits));
      const sumLabel =
        sum.value == null
          ? "total: —"
          : `total: ${escapeHtml(formatCredits(sum.value, { partial: sum.partial }).text)}${
              sum.partial ? " (partial)" : ""
            }`;
      const body = list
        .map((s) => {
          const cell = (value) => `<td title="${escapeHtml(value)}">${escapeHtml(value)}</td>`;
          const sessionId = s.id.length > 8 ? `${s.id.slice(0, 8)}…` : s.id;
          const models = cell((s.models ?? []).map((m) => m.model).filter(Boolean).join(", ") || "Unknown");
          const cells = isOther()
            ? `<td title="${escapeHtml(s.id)}">${escapeHtml(sessionId)}</td>
            ${cell(s.repository || "Unknown")}
            ${cell(when(s.startedAt))}
            ${cell(when(s.lastRecordedAt))}
            ${models}`
            : `${cell(label(s, "project"))}
            ${cell(label(s, "task"))}
            ${cell(label(s, "phase"))}
            ${cell(label(s, "subtask"))}
            ${cell(s.status ?? "—")}
            <td title="${escapeHtml(s.id)}">${escapeHtml(sessionId)}</td>
            ${models}`;
          return `<tr class="${s.id === state.selectedSessionId ? "on" : ""}" data-session="${escapeHtml(s.id)}" tabindex="0">
            ${cells}
            <td>${renderCredits(s.credits)}</td>
          </tr>`;
        })
        .join("");
      return `<tr class="group-head"><th scope="rowgroup" colspan="${columns.length}">${escapeHtml(name)} · ${list.length} · ${sumLabel}</th></tr>${body}`;
    })
    .join("");

  const empty = isOther() && !sessionsList().length
    ? "No other local Copilot sessions recorded."
    : "No sessions for these filters.";
  main.innerHTML = `${collection}${warnings}<table class="ledger">
    <thead><tr>${columns.map((name) => `<th scope="col">${name}</th>`).join("")}</tr></thead>
    <tbody>${blocks || `<tr class="ledger-empty"><td colspan="${columns.length}">${empty}</td></tr>`}</tbody>
  </table>`;
  main.querySelectorAll("[data-session]").forEach((row) => {
    const select = (keyboard = false) => {
      state.selectedSessionId = row.dataset.session;
      renderResults();
      if (keyboard) {
        [...main.querySelectorAll("[data-session]")]
          .find((item) => item.dataset.session === state.selectedSessionId)?.focus();
      }
    };
    row.addEventListener("click", () => select());
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(true);
      }
    });
  });
}

function clearSelection() {
  if (!state.selectedSessionId) return;
  state.selectedSessionId = null;
  renderResults();
}

function chatCardFor(session) {
  return (session.associations ?? []).map((a) => a?.card).find((card) => card);
}

function syncLayoutSelection() {
  document.querySelector(".ledger-layout")?.classList.toggle(
    "has-selection",
    Boolean(state.selectedSessionId),
  );
}

function renderDetail() {
  const el = document.getElementById("ledger-detail");
  if (!el) return;
  const session = sessionsList().find((s) => s.id === state.selectedSessionId);
  if (!session) {
    el.innerHTML = "";
    return;
  }
  const models = (session.models ?? [])
    .map(
      (m) =>
        `<li>${escapeHtml(m.model ?? "Unknown")} · ${escapeHtml(String(m.calls ?? "—"))} calls · ${renderCredits({
          value: m.credits,
          partial: m.creditsPartial,
        })}</li>`,
    )
    .join("");
  const assoc = [...new Set((session.associations ?? []).map((a) =>
    [a.task || a.card, a.subtask, a.phase, a.project].filter(Boolean).join(" · ")).filter(Boolean))]
    .map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const number = (metric) => metric?.value == null ? "—"
    : `${metric.partial ? "≥ " : ""}${Number(metric.value).toLocaleString()}`;
  const cardKey = chatCardFor(session);
  const chatEnabled = window.__SHELL_FEATURES__?.chat === true;
  const chatBtn =
    cardKey && chatEnabled
      ? `<button type="button" class="chat-jump" data-session-chat="${escapeHtml(session.id)}" data-card-key="${escapeHtml(cardKey)}">Chat</button>`
      : "";
  el.innerHTML = `
    <div class="ledger-detail-head">
      <div>
        <p class="kicker">${escapeHtml(session.status ?? "—")} · last recorded</p>
        <h2>${escapeHtml(session.id)}</h2>
      </div>
      <button type="button" class="ledger-detail-close" data-session-close aria-label="Close">×</button>
    </div>
    ${chatBtn ? `<div class="ledger-detail-actions">${chatBtn}</div>` : ""}
    <dl class="detail-grid">
      ${isOther() ? "" : `<dt>Task</dt><dd>${escapeHtml(label(session, "task"))}</dd>
      <dt>Project</dt><dd>${escapeHtml(label(session, "project"))}</dd>
      <dt>Phase</dt><dd>${escapeHtml(label(session, "phase"))}</dd>
      <dt>Subtask</dt><dd>${escapeHtml(label(session, "subtask"))}</dd>`}
      <dt>Repository</dt><dd>${escapeHtml(session.repository || "Unknown")}</dd>
      <dt>Calls</dt><dd>${escapeHtml(session.calls == null ? "—" : Number(session.calls).toLocaleString())}</dd>
      <dt>AI credits</dt><dd>${renderCredits(session.credits)}</dd>
      <dt>Cache read</dt><dd>${escapeHtml(number(session.cache?.read))}</dd>
      <dt>Cache write</dt><dd>${escapeHtml(number(session.cache?.write))}</dd>
      <dt>Started</dt><dd>${escapeHtml(when(session.startedAt))}</dd>
      <dt>Last recorded</dt><dd>${escapeHtml(when(session.lastRecordedAt))}</dd>
      <dt>Sources</dt><dd>${escapeHtml((session.sources ?? []).join(", ") || "—")}</dd>
    </dl>
    <h3>Models</h3>
    <ul>${models || "<li>—</li>"}</ul>
    ${isOther() ? "" : `<h3>Associations</h3>
    <ul>${assoc || "<li>—</li>"}</ul>`}
  `;
}

function renderResults() {
  const rows = filteredSessions();
  if (state.selectedSessionId && !rows.some((session) => session.id === state.selectedSessionId)) {
    state.selectedSessionId = null;
  }
  const count = document.querySelector("#toolbar [data-sessions-count]");
  if (count) count.textContent = `${rows.length} sessions`;
  const advanced = document.querySelector("#toolbar [data-advanced-toggle]");
  const activeFilters = Number(state.task !== "all") + Number(state.model !== "all") + Number(state.creditsOnly);
  if (advanced) advanced.textContent = `More filters${activeFilters ? ` (${activeFilters})` : ""}`;
  document.querySelectorAll("#toolbar [data-group]").forEach((button) => {
    const selected = button.dataset.group === state.groupBy;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  syncLayoutSelection();
  renderTable(rows);
  renderDetail();
}

function render() {
  if (window.__SHELL_FEATURES__ && !window.__SHELL_FEATURES__.sessions) return;
  renderToolbar(filteredSessions());
  renderResults();
}

async function loadSessions() {
  if (window.__SHELL_FEATURES__ && !window.__SHELL_FEATURES__.sessions) return;
  const request = ++state.requestId;
  const scope = state.scope;
  state.loading = true;
  state.error = null;
  render();
  let payload = null;
  let error = null;
  try {
    const res = await fetch(scope === "tracked" ? "/api/sessions" : `/api/sessions?scope=${scope}`, {
      cache: "no-store",
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || res.statusText || "Sessions unavailable");
    }
    if (!Array.isArray(data?.sessions) || (data.warnings != null && !Array.isArray(data.warnings))
        || (data.scope != null && data.scope !== scope)) {
      throw new Error("Invalid sessions response");
    }
    payload = data;
  } catch (err) {
    error = err.message || String(err);
  }
  // A newer request (e.g. a tab switch) owns the view; drop this late response.
  if (request !== state.requestId) return;
  state.payload = payload;
  state.error = error;
  if (Array.isArray(payload?.scopes)) state.scopes = payload.scopes;
  state.loading = false;
  render();
}

function switchScope(next, { focus = false } = {}) {
  if (next === state.scope || !SCOPE_LABELS[next]) return;
  savedFilters[state.scope] = Object.fromEntries(FILTER_KEYS.map((key) => [key, state[key]]));
  Object.assign(state, savedFilters[next] ?? filterDefaults(next));
  state.scope = next;
  state.payload = null;
  void loadSessions();
  if (focus) document.querySelector(`#toolbar [data-scope="${next}"]`)?.focus();
}

async function collectAnalytics() {
  if (state.collecting) return;
  state.collecting = true;
  state.collectError = null;
  renderResults();
  try {
    const response = await fetch("/api/analytics/collect", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Board-Intent": "1" },
      body: "{}",
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message || "Analytics collection failed");
    await loadSessions();
  } catch (error) {
    state.collectError = error.message || String(error);
  } finally {
    state.collecting = false;
    renderResults();
  }
}

function bind() {
  const root = document.getElementById("run-sessions") || document.body;
  root.addEventListener("change", (event) => {
    const t = event.target;
    if (!(t instanceof HTMLElement)) return;
    const key = t.dataset.filter;
    if (!key) return;
    if (key === "creditsOnly") state.creditsOnly = t.checked;
    else state[key] = t.value;
    renderResults();
  });
  root.addEventListener("input", (event) => {
    const t = event.target;
    if (t?.dataset?.filter === "q") {
      state.q = t.value;
      renderResults();
    }
  });
  root.addEventListener("click", (event) => {
    const scopeTab = event.target.closest("[data-scope]");
    if (scopeTab) {
      switchScope(scopeTab.dataset.scope, { focus: true });
      return;
    }
    if (event.target.closest("[data-analytics-collect]")) {
      void collectAnalytics();
      return;
    }
    if (event.target.closest("[data-session-close]")) {
      clearSelection();
      return;
    }
    const chatJump = event.target.closest("[data-session-chat]");
    if (chatJump?.dataset.cardKey) {
      window.dispatchEvent(
        new CustomEvent("jarvis:select-card", {
          detail: {
            cardKey: chatJump.dataset.cardKey,
            openPipeline: true,
            sessionId: chatJump.dataset.sessionChat || null,
          },
        }),
      );
      return;
    }
    const group = event.target.closest("[data-group]");
    if (group) {
      state.groupBy = group.dataset.group;
      renderResults();
      return;
    }
    const advanced = event.target.closest("[data-advanced-toggle]");
    if (advanced) {
      state.advancedOpen = !state.advancedOpen;
      advanced.setAttribute("aria-expanded", String(state.advancedOpen));
      document.getElementById("sessions-advanced-filters").hidden = !state.advancedOpen;
      return;
    }
    if (event.target.closest("[data-sessions-retry]")) loadSessions();
  });
  root.addEventListener("keydown", (event) => {
    const tab = event.target.closest?.("[data-scope]");
    if (tab && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const scopes = Object.keys(SCOPE_LABELS);
      const index = scopes.indexOf(tab.dataset.scope);
      const next = event.key === "Home" ? 0 : event.key === "End" ? scopes.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + scopes.length) % scopes.length;
      switchScope(scopes[next], { focus: true });
      return;
    }
    if (event.key !== "Escape") return;
    if (event.target.closest("input, select, textarea, [contenteditable]")) return;
    if (!state.selectedSessionId) return;
    event.preventDefault();
    clearSelection();
  });
}

function maybeInit() {
  const features = window.__SHELL_FEATURES__;
  if (features && features.sessions === false) return;
  // Wait for app boot to publish features; retry briefly.
  if (!features) {
    setTimeout(maybeInit, 50);
    return;
  }
  if (!features.sessions) return;
  bind();
  loadSessions();
  const view = document.getElementById("run-sessions");
  if (view) {
    // Every new visit to Sessions starts on the tracked group.
    new MutationObserver(() => {
      if (!view.hidden || state.scope === "tracked") return;
      switchScope("tracked");
    }).observe(view, { attributes: true, attributeFilter: ["hidden"] });
  }
}

maybeInit();
