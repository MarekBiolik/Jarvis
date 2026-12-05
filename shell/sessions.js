/** Sessions ledger from GET /api/sessions (host-provided AI credits). */
import { formatCredits, sumCredits } from "./lib/credits.js";

const state = {
  project: "all",
  status: "all",
  task: "all",
  model: "all",
  creditsOnly: false,
  q: "",
  groupBy: "project",
  selectedSessionId: null,
  payload: null,
  error: null,
  loading: false,
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sessionsList() {
  return state.payload?.sessions ?? [];
}

function filteredSessions() {
  const q = state.q.trim().toLowerCase();
  return sessionsList().filter((s) => {
    const projectId = s.project?.id ?? "none";
    if (state.project !== "all" && projectId !== state.project) return false;
    if (state.status !== "all" && s.status !== state.status) return false;
    if (state.task !== "all") {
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
    const hay = `${s.title ?? ""} ${s.id} ${(s.associations ?? [])
      .map((a) => `${a.task} ${a.phase}`)
      .join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
}

function projectOptions() {
  const ids = new Map();
  for (const s of sessionsList()) {
    if (s.project?.id) ids.set(s.project.id, s.project.label ?? s.project.id);
    else ids.set("none", "Bez projektu");
  }
  return [...ids.entries()];
}

function renderCredits(credits) {
  const f = formatCredits(credits?.value, { partial: credits?.partial });
  const partial = f.partial
    ? ` <span class="credits-partial" title="${escapeHtml(f.title)}">${escapeHtml(f.label)}</span>`
    : "";
  return `<span title="${escapeHtml(f.title || "")}">${escapeHtml(f.text)}</span>${partial}`;
}

function renderToolbar(rows) {
  const toolbar = document.getElementById("toolbar");
  if (!toolbar) return;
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
  const models = [
    ...new Set(sessionsList().flatMap((s) => (s.models ?? []).map((m) => m.model).filter(Boolean))),
  ];
  toolbar.innerHTML = `
    <p class="count">${rows.length} sessions · last recorded status (not live)</p>
    <label>Project
      <select data-filter="project">
        <option value="all">all</option>${projects}
      </select>
    </label>
    <label>Status
      <select data-filter="status">
        <option value="all">all</option>
        ${statuses.map((s) => `<option value="${escapeHtml(s)}" ${state.status === s ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}
      </select>
    </label>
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
    <label>Search <input type="search" data-filter="q" value="${escapeHtml(state.q)}"></label>
    <label>Group
      <select data-filter="groupBy">
        <option value="project" ${state.groupBy === "project" ? "selected" : ""}>project</option>
        <option value="task" ${state.groupBy === "task" ? "selected" : ""}>task</option>
        <option value="none" ${state.groupBy === "none" ? "selected" : ""}>none</option>
      </select>
    </label>
  `;
}

function groupKey(session) {
  if (state.groupBy === "task") {
    return (session.associations ?? [])[0]?.task ?? "Bez zadania";
  }
  if (state.groupBy === "project") {
    return session.project?.label ?? "Bez projektu";
  }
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
  if (!rows.length) {
    main.innerHTML = `<p class="sub">No sessions for these filters.</p>`;
    return;
  }
  const warnings = state.payload?.warnings?.length
    ? `<details class="sessions-warnings"><summary>${state.payload.warnings.length} source warning(s)</summary>
        <ul>${state.payload.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
       </details>`
    : "";

  const groups = new Map();
  for (const s of rows) {
    const key = groupKey(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }

  const blocks = [...groups.entries()]
    .map(([name, list]) => {
      const sum = sumCredits(list.map((s) => s.credits));
      const sumLabel =
        sum.value == null
          ? "suma: —"
          : `suma: ${escapeHtml(formatCredits(sum.value, { partial: sum.partial }).text)}${
              sum.partial ? " (częściowe)" : ""
            }`;
      const body = list
        .map((s) => {
          const assoc = (s.associations ?? [])
            .map((a) => `${a.task ?? "?"} · ${a.phase ?? "?"}`)
            .join(", ");
          return `<tr class="${s.id === state.selectedSessionId ? "on" : ""}" data-session="${escapeHtml(s.id)}" tabindex="0">
            <td>${escapeHtml(s.title ?? s.id)}</td>
            <td>${escapeHtml(s.status ?? "—")}</td>
            <td>${escapeHtml(s.project?.label ?? "Bez projektu")}</td>
            <td>${escapeHtml(assoc || "—")}</td>
            <td>${renderCredits(s.credits)}</td>
          </tr>`;
        })
        .join("");
      return `<section class="sessions-group">
        <h3>${escapeHtml(name)} <span class="sub">${list.length} · ${sumLabel}</span></h3>
        <table class="ledger">
          <thead><tr><th>Title</th><th>Status</th><th>Project</th><th>Associations</th><th>Credits</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </section>`;
    })
    .join("");

  main.innerHTML = warnings + blocks;
  main.querySelectorAll("[data-session]").forEach((row) => {
    row.addEventListener("click", () => {
      state.selectedSessionId = row.dataset.session;
      render();
    });
  });
}

function renderDetail() {
  const el = document.getElementById("ledger-detail");
  if (!el) return;
  const session = sessionsList().find((s) => s.id === state.selectedSessionId);
  if (!session) {
    el.innerHTML = `<p class="sub">Select a session</p>`;
    return;
  }
  const models = (session.models ?? [])
    .map(
      (m) =>
        `<li>${escapeHtml(m.model)} · ${escapeHtml(String(m.calls ?? 0))} calls · ${renderCredits({
          value: m.credits,
          partial: m.creditsPartial,
        })}</li>`,
    )
    .join("");
  const assoc = (session.associations ?? [])
    .map(
      (a) =>
        `<li><code>${escapeHtml(a.card ?? "")}</code> ${escapeHtml(a.task ?? "")} · ${escapeHtml(a.phase ?? "")}</li>`,
    )
    .join("");
  const tokens = session.tokens
    ? `<dt>Tokens</dt><dd>in ${escapeHtml(String(session.tokens.input ?? "—"))} / out ${escapeHtml(String(session.tokens.output ?? "—"))}</dd>`
    : "";
  el.innerHTML = `
    <p class="kicker">${escapeHtml(session.status ?? "—")} · last recorded</p>
    <h2>${escapeHtml(session.title ?? session.id)}</h2>
    <dl>
      <dt>Project</dt><dd>${escapeHtml(session.project?.label ?? "Bez projektu")}</dd>
      <dt>Credits</dt><dd>${renderCredits(session.credits)}</dd>
      <dt>Started</dt><dd>${escapeHtml(session.startedAt ?? "—")}</dd>
      <dt>Last recorded</dt><dd>${escapeHtml(session.lastRecordedAt ?? "—")}</dd>
      <dt>Sources</dt><dd>${escapeHtml((session.sources ?? []).join(", ") || "—")}</dd>
      ${tokens}
    </dl>
    <h3>Models</h3>
    <ul>${models || "<li>—</li>"}</ul>
    <h3>Associations</h3>
    <ul>${assoc || "<li>—</li>"}</ul>
  `;
}

function render() {
  if (window.__SHELL_FEATURES__ && !window.__SHELL_FEATURES__.sessions) return;
  const rows = filteredSessions();
  renderToolbar(rows);
  renderTable(rows);
  renderDetail();
}

async function loadSessions() {
  if (window.__SHELL_FEATURES__ && !window.__SHELL_FEATURES__.sessions) return;
  state.loading = true;
  state.error = null;
  render();
  try {
    const res = await fetch("/api/sessions", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || res.statusText || "Sessions unavailable");
    }
    state.payload = data;
  } catch (err) {
    state.error = err.message || String(err);
    state.payload = null;
  } finally {
    state.loading = false;
    render();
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
    render();
  });
  root.addEventListener("input", (event) => {
    const t = event.target;
    if (t?.dataset?.filter === "q") {
      state.q = t.value;
      render();
    }
  });
  root.addEventListener("click", (event) => {
    if (event.target.closest("[data-sessions-retry]")) loadSessions();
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
}

maybeInit();
