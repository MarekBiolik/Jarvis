/** Fixture ledger for Copilot sessions. Shape mirrors pipeline runs + usage credits. */

const PHASES = ["open", "implement", "verify", "maintain", "merged"];

const FIXTURE = {
  generatedAt: "2026-04-03T09:40:00.000Z",
  tasks: [
    {
      key: "PROJ-12",
      title: "Membership renewals on pause",
      phase: "implement",
      subtasks: [
        { id: "api", title: "Pause API + ledger", status: "done" },
        { id: "ui", title: "Member portal banner", status: "pending" },
      ],
      runs: [
        { id: "r-p12-o1", phase: "open", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_open_12a", startedAt: "2026-04-02T08:00:00Z", finishedAt: "2026-04-02T08:12:00Z", credits: 0.42 },
        { id: "r-p12-i1", phase: "implement", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: "api", agentId: "cplt_impl_api", startedAt: "2026-04-02T09:00:00Z", finishedAt: "2026-04-02T09:40:00Z", credits: 1.15 },
        { id: "r-p12-i2", phase: "implement", status: "running", provider: "copilot", modelId: "gpt-5.4", subtaskId: "ui", agentId: "cplt_impl_ui", startedAt: "2026-04-03T09:10:00Z", finishedAt: null, credits: 0.31 },
      ],
    },
    {
      key: "PROJ-18",
      title: "Invoice PDF watermark",
      phase: "verify",
      subtasks: [{ id: "pdf", title: "Watermark renderer", status: "done" }],
      runs: [
        { id: "r-p18-o1", phase: "open", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_open_18", startedAt: "2026-04-01T11:00:00Z", finishedAt: "2026-04-01T11:08:00Z", credits: 0.28 },
        { id: "r-p18-i1", phase: "implement", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: "pdf", agentId: "cplt_impl_pdf", startedAt: "2026-04-01T12:00:00Z", finishedAt: "2026-04-01T12:55:00Z", credits: 1.9 },
        { id: "r-p18-v1", phase: "verify", status: "error", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_ver_18a", startedAt: "2026-04-02T14:00:00Z", finishedAt: "2026-04-02T14:06:00Z", credits: 0.18 },
        { id: "r-p18-v2", phase: "verify", status: "running", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_ver_18b", startedAt: "2026-04-03T08:50:00Z", finishedAt: null, credits: 0.09 },
      ],
    },
    {
      key: "OPS-4",
      title: "Nightly backup smoke check",
      phase: "maintain",
      subtasks: [],
      runs: [
        { id: "r-o4-o1", phase: "open", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_open_ops4", startedAt: "2026-03-28T07:00:00Z", finishedAt: "2026-03-28T07:05:00Z", credits: 0.12 },
        { id: "r-o4-i1", phase: "implement", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: "all", agentId: "cplt_impl_ops4", startedAt: "2026-03-28T08:00:00Z", finishedAt: "2026-03-28T08:35:00Z", credits: 0.77 },
        { id: "r-o4-v1", phase: "verify", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_ver_ops4", startedAt: "2026-03-29T10:00:00Z", finishedAt: "2026-03-29T10:20:00Z", credits: 0.35 },
        { id: "r-o4-m1", phase: "maintain", status: "finished", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_mnt_ops4a", startedAt: "2026-04-01T16:00:00Z", finishedAt: "2026-04-01T16:18:00Z", credits: 0.22 },
        { id: "r-o4-m2", phase: "maintain", status: "pending", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: null, startedAt: null, finishedAt: null, credits: 0 },
      ],
    },
    {
      key: "OPS-9",
      title: "Alert routing for Jenkins red",
      phase: "open",
      subtasks: [],
      runs: [
        { id: "r-o9-o1", phase: "open", status: "running", provider: "copilot", modelId: "gpt-5.4", subtaskId: null, agentId: "cplt_open_ops9", startedAt: "2026-04-03T09:30:00Z", finishedAt: null, credits: 0.05 },
      ],
    },
  ],
};

const state = {
  project: "all",
  phase: "all",
  status: "all",
  q: "",
  groupBy: "task",
  selectedSessionId: null,
};

function projectOf(key) {
  const i = String(key).lastIndexOf("-");
  return i > 0 ? key.slice(0, i) : key;
}

function sessionsFlat() {
  const out = [];
  for (const task of FIXTURE.tasks) {
    const project = projectOf(task.key);
    for (const run of task.runs) {
      out.push({
        ...run,
        taskKey: task.key,
        taskTitle: task.title,
        taskPhase: task.phase,
        project,
      });
    }
  }
  return out;
}

function filteredSessions() {
  const q = state.q.trim().toLowerCase();
  return sessionsFlat().filter((s) => {
    if (state.project !== "all" && s.project !== state.project) return false;
    if (state.phase !== "all" && s.phase !== state.phase) return false;
    if (state.status !== "all" && s.status !== state.status) return false;
    if (!q) return true;
    const hay = `${s.taskKey} ${s.taskTitle} ${s.agentId ?? ""} ${s.subtaskId ?? ""} ${s.id}`.toLowerCase();
    return hay.includes(q);
  });
}

function projects() {
  return [...new Set(FIXTURE.tasks.map((t) => projectOf(t.key)))].sort();
}

function statuses() {
  return [...new Set(sessionsFlat().map((s) => s.status))].sort();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function credits(n) {
  return `${Number(n ?? 0).toFixed(2)} cr`;
}

function findSession(id) {
  return sessionsFlat().find((s) => s.id === id) ?? null;
}

function formatWhen(value) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

function renderToolbar(sessions) {
  const root = document.getElementById("toolbar");
  root.innerHTML = `
    <label>Project
      <select id="f-project">
        <option value="all">all</option>
        ${projects().map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("")}
      </select>
    </label>
    <label>Phase
      <select id="f-phase">
        <option value="all">all</option>
        ${PHASES.map((p) => `<option value="${p}">${p}</option>`).join("")}
      </select>
    </label>
    <label>Status
      <select id="f-status">
        <option value="all">all</option>
        ${statuses().map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("")}
      </select>
    </label>
    <label>Search
      <input id="f-q" type="search" placeholder="key / agent / subtask" value="${escapeHtml(state.q)}">
    </label>
    <div class="seg" role="group" aria-label="Group by">
      ${["project", "task", "phase"].map((g) => `
        <button type="button" class="${state.groupBy === g ? "on" : ""}" data-group="${g}">${g}</button>
      `).join("")}
    </div>
    <p class="count">${sessions.length} sessions</p>
  `;
  root.querySelector("#f-project").value = state.project;
  root.querySelector("#f-phase").value = state.phase;
  root.querySelector("#f-status").value = state.status;
  root.querySelector("#f-project").onchange = (e) => { state.project = e.target.value; render(); };
  root.querySelector("#f-phase").onchange = (e) => { state.phase = e.target.value; render(); };
  root.querySelector("#f-status").onchange = (e) => { state.status = e.target.value; render(); };
  root.querySelector("#f-q").oninput = (e) => { state.q = e.target.value; render(); };
  root.querySelectorAll("[data-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.groupBy = btn.dataset.group;
      render();
    });
  });
}

function renderTable(sessions) {
  const root = document.getElementById("ledger-main");
  const groupKey =
    state.groupBy === "project"
      ? (s) => s.project
      : state.groupBy === "phase"
        ? (s) => s.phase
        : (s) => s.taskKey;

  const groups = new Map();
  for (const s of sessions) {
    const g = groupKey(s);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(s);
  }
  const keys = [...groups.keys()].sort();

  const rows = keys.map((g) => {
    const body = groups.get(g).map((s) => `
      <tr class="${s.id === state.selectedSessionId ? "on" : ""}" data-session="${escapeHtml(s.id)}" tabindex="0">
        <td>${escapeHtml(s.project)}</td>
        <td title="${escapeHtml(s.taskTitle)}">${escapeHtml(s.taskKey)}</td>
        <td>${escapeHtml(s.phase)}</td>
        <td>${escapeHtml(s.subtaskId ?? "—")}</td>
        <td>
          <span class="status-cell">
            <span class="status-dot ${escapeHtml(s.status)}"></span>
            ${escapeHtml(s.status)}
          </span>
        </td>
        <td>${escapeHtml(s.agentId ?? s.id)}</td>
        <td>${escapeHtml(s.modelId)}</td>
        <td>${credits(s.credits)}</td>
      </tr>`).join("");
    return `<tr class="group-head"><td colspan="8">${escapeHtml(g)} · ${groups.get(g).length}</td></tr>${body}`;
  }).join("");

  root.innerHTML = `
    <table class="ledger">
      <thead>
        <tr>
          <th>Project</th>
          <th>Task</th>
          <th>Phase</th>
          <th>Subtask</th>
          <th>Status</th>
          <th>Session</th>
          <th>Model</th>
          <th>Credits</th>
        </tr>
      </thead>
      <tbody>
        ${rows || `<tr class="ledger-empty"><td colspan="8">No sessions for these filters.</td></tr>`}
      </tbody>
    </table>
  `;

  root.querySelectorAll("tr[data-session]").forEach((tr) => {
    const pick = () => {
      state.selectedSessionId = tr.dataset.session;
      render();
    };
    tr.addEventListener("click", pick);
    tr.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pick();
      }
    });
  });
}

function renderDetail() {
  const root = document.getElementById("ledger-detail");
  const session = findSession(state.selectedSessionId);
  if (!session) {
    root.innerHTML = `
      <p class="kicker">Session</p>
      <p class="detail-empty">Select a row to inspect one Copilot run.</p>
    `;
    return;
  }

  root.innerHTML = `
    <p class="kicker">${escapeHtml(session.status)}</p>
    <h2>${escapeHtml(session.agentId ?? session.id)}</h2>
    <p class="sub">${escapeHtml(session.taskKey)} · ${escapeHtml(session.taskTitle)}</p>
    <dl class="detail-grid">
      <dt>Project</dt><dd>${escapeHtml(session.project)}</dd>
      <dt>Phase</dt><dd>${escapeHtml(session.phase)}</dd>
      <dt>Subtask</dt><dd>${escapeHtml(session.subtaskId ?? "—")}</dd>
      <dt>Provider</dt><dd>${escapeHtml(session.provider)}</dd>
      <dt>Model</dt><dd>${escapeHtml(session.modelId)}</dd>
      <dt>Credits</dt><dd>${credits(session.credits)}</dd>
      <dt>Started</dt><dd>${escapeHtml(formatWhen(session.startedAt))}</dd>
      <dt>Finished</dt><dd>${escapeHtml(formatWhen(session.finishedAt))}</dd>
      <dt>Run id</dt><dd>${escapeHtml(session.id)}</dd>
    </dl>
  `;
}

function render() {
  const sessions = filteredSessions();
  if (state.selectedSessionId && !sessions.some((s) => s.id === state.selectedSessionId)) {
    state.selectedSessionId = null;
  }
  renderToolbar(sessions);
  renderTable(sessions);
  renderDetail();
}

render();
