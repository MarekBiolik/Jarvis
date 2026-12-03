import { updateBoard } from "./board.js";

const PHASES = [
  { id: "open", title: "OPEN", hint: "analysis · plan" },
  { id: "implement", title: "IMPLEMENT", hint: "code · draft PR" },
  { id: "verify", title: "VERIFY", hint: "self-review · CI" },
  { id: "maintain", title: "MAINTAIN", hint: "comments · approvals" },
  { id: "merged", title: "MERGED", hint: "shipped" },
];

const KIND = {
  jira_comment: "Tracker comment",
  pr_reply: "PR reply",
  mark_ready: "Ready for review",
  merge: "Merge",
};

const HUD_TONE = {
  hold: "#00B4FF",
  waiting: "#F5C518",
  working: "#FF6A12",
  error: "#FF4D4D",
};

const QUEUE_COLLAPSED_KEY = "jarvis.taskQueue.collapsed";

let selected = null;
let model = { columns: {}, approvals: [] };
/** Observer-shaped board payload from /api/subtasks */
let boardModel = { columns: [], cards: [] };
let showDebug = false;
const status = document.getElementById("status");
const queueEl = document.getElementById("task-queue");
const queueBody = document.getElementById("task-queue-body");
const queueToggle = document.getElementById("task-queue-toggle");

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function tasks() {
  return PHASES.flatMap((phase) =>
    (model.columns[phase.id] ?? []).map((task) => ({ ...task, phase: phase.id })),
  );
}

function approvalsFor(key) {
  return (model.approvals ?? []).filter((item) => item.taskKey === key);
}

function hudState(task) {
  if (!task) return "idle";
  if (task.fault || task.session?.status === "error") return "error";
  if ((task.pendingApprovals ?? []).length > 0 || task.blocked === "approval") return "waiting";
  if (
    task.session?.status === "running" ||
    task.badge === "running" ||
    (task.runs ?? []).some((r) => r.status === "running")
  ) {
    return "working";
  }
  if (task.holdNext || task.blocked === "held") return "paused";
  return "idle";
}

function fifo(a, b) {
  const ta = Date.parse(a.updatedAt ?? 0) || 0;
  const tb = Date.parse(b.updatedAt ?? 0) || 0;
  return ta - tb;
}

function attentionList(list) {
  const buckets = [
    { title: "Waiting", pick: (task) => task.phase !== "merged" && hudState(task) === "waiting" },
    { title: "Working", pick: (task) => task.phase !== "merged" && hudState(task) === "working" },
    {
      title: "Hold",
      pick: (task) => {
        if (task.phase === "merged") return false;
        const hud = hudState(task);
        return hud === "idle" || hud === "paused" || hud === "error";
      },
    },
    { title: "Merged", pick: (task) => task.phase === "merged" },
  ];
  return buckets
    .map((bucket) => {
      const group = list.filter(bucket.pick).sort((a, b) => {
        const errA = hudState(a) === "error" ? 0 : 1;
        const errB = hudState(b) === "error" ? 0 : 1;
        if (errA !== errB) return errA - errB;
        return fifo(a, b);
      });
      const buttons = group.length
        ? group
            .map((task) => {
              const paused = Boolean(task.holdNext || task.blocked === "held");
              const hud = hudState(task);
              const stateLabel =
                task.phase === "merged"
                  ? "merged"
                  : `${hud === "paused" ? "paused" : hud}${task.phase ? ` · ${task.phase}` : ""}`;
              return `
          <div class="task-row ${task.key === selected ? "on" : ""} ${paused ? "paused" : ""}">
            <button type="button" class="task-pick ${task.key === selected ? "on" : ""}" data-key="${escapeHtml(task.key)}">
              ${escapeHtml(task.key)} ${escapeHtml(task.title)}
              <span>${escapeHtml(stateLabel)}${paused ? " · paused" : ""}</span>
            </button>
            ${
              task.phase === "merged"
                ? ""
                : `<button type="button" class="task-pause ${paused ? "on" : ""}" data-hold-task="${escapeHtml(task.key)}" title="${paused ? "Resume this task" : "Pause further work on this task"}" aria-pressed="${paused ? "true" : "false"}">${paused ? "▶" : "⏸"}</button>`
            }
          </div>`;
            })
            .join("")
        : `<p class="sub">empty</p>`;
      return `<h3>${bucket.title}</h3>${buttons}`;
    })
    .join("");
}

function threadHtml(task) {
  const lines = task?.transcript ?? [];
  if (!lines.length) {
    return `<p class="chat-empty">Message the session or wait for a tick artifact.</p>`;
  }
  return lines
    .map((msg) => {
      const role = msg.role === "you" ? "you" : msg.role === "agent" ? "agent" : "agent";
      const text = msg.text ?? msg.body ?? JSON.stringify(msg);
      return `<p class="bubble ${role}">${escapeHtml(text)}</p>`;
    })
    .join("");
}

function simulationBlock(task) {
  if (!task || !showDebug) return "";
  const prs = task.prs ?? [];
  const prButtons = prs
    .map(
      (pr) => `
      <div class="sim-pr">
        <p class="mono">PR ${escapeHtml(pr.id)} · ${escapeHtml(pr.repoId)} · CI ${escapeHtml(pr.ci)}${pr.draft ? " · draft" : ""}${pr.approved ? " · approved" : ""}</p>
        <div class="actions">
          <button type="button" data-mock-ci="${escapeHtml(pr.id)}" data-ci="green">CI green</button>
          <button type="button" data-mock-ci="${escapeHtml(pr.id)}" data-ci="red">CI red</button>
          <button type="button" data-mock-ci="${escapeHtml(pr.id)}" data-ci="pending">CI pending</button>
          <button type="button" data-mock-comment="${escapeHtml(pr.id)}">Comment</button>
          <button type="button" data-mock-behind="${escapeHtml(pr.id)}">Behind</button>
          <button type="button" data-mock-approved="${escapeHtml(pr.id)}">Approved</button>
        </div>
      </div>`,
    )
    .join("");
  return `
    <div class="sim">
      <p class="kicker">Debug · Simulation</p>
      ${prButtons || `<p class="sub">No PRs yet — CI controls appear after implement.</p>`}
      <div class="actions">
        <button type="button" data-mock-jira="${escapeHtml(task.key)}">Tracker reply</button>
        <button type="button" data-tick>Tick now</button>
      </div>
    </div>`;
}

function isQueueCollapsed() {
  try {
    return localStorage.getItem(QUEUE_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function applyQueueCollapsed(collapsed) {
  if (!queueEl || !queueToggle) return;
  queueEl.classList.toggle("collapsed", collapsed);
  queueToggle.setAttribute("aria-expanded", String(!collapsed));
  queueToggle.title = collapsed ? "Expand queue" : "Collapse queue";
}

function setQueueCollapsed(collapsed) {
  applyQueueCollapsed(collapsed);
  try {
    localStorage.setItem(QUEUE_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

function renderQueue(list) {
  if (!queueBody) return;
  queueBody.innerHTML = attentionList(list);
}

function renderChat(list) {
  const current = list.find((task) => task.key === selected) ?? list[0] ?? null;
  if (current) selected = current.key;
  const state = hudState(current);
  const tone = HUD_TONE[state] ?? HUD_TONE.hold;
  const pending = current ? approvalsFor(current.key) : [];
  const decision = pending
    .map(
      (item) => `
      <p class="kicker">${escapeHtml(KIND[item.kind] ?? item.kind)}</p>
      <p>${escapeHtml(item.draft)}</p>
      <div class="actions">
        <button class="primary" type="button" data-accept="${escapeHtml(current.key)}" data-id="${escapeHtml(item.id)}">Accept</button>
        <button type="button" data-reject="${escapeHtml(current.key)}" data-id="${escapeHtml(item.id)}">Reject</button>
      </div>`,
    )
    .join("");

  const deferred = current?.lastDeferred
    ? `<p class="mono">Deferred: ${escapeHtml(current.lastDeferred.reason ?? "")}</p>`
    : "";
  const agentLine = current?.session?.agentId || current?.session?.id
    ? `<p class="mono">Session ${escapeHtml(current.session.agentId ?? current.session.id)} · ${escapeHtml(current.session.status ?? "")}</p>`
    : "";

  document.getElementById("view-chat").innerHTML = `
    <div class="chat">
      <section class="chat-panel">
        <header class="chat-head">
          <p class="kicker" style="color:${tone}">${state}${state === "waiting" ? " · ?" : ""} · ${current ? escapeHtml(current.phase) : "—"}</p>
          <h2>${current ? escapeHtml(current.key) : "—"}</h2>
          <p>${current ? escapeHtml(current.title) : "No active tasks in the ledger"}</p>
          ${agentLine}
          ${deferred}
          <div class="chat-tools actions">
            <button type="button" data-toggle-debug class="${showDebug ? "on" : ""}">Debug</button>
          </div>
        </header>
        <div class="thread">${threadHtml(current)}</div>
        ${decision ? `<div class="chat-decide">${decision}</div>` : ""}
        <form class="chat-form" data-chat="${current ? escapeHtml(current.key) : ""}">
          <input name="text" placeholder="Message the session…" autocomplete="off" ${current ? "" : "disabled"}>
          <button type="submit" ${current ? "" : "disabled"}>Send</button>
        </form>
        ${simulationBlock(current)}
      </section>
    </div>`;
  const box = document.querySelector("#view-chat .thread");
  if (box) box.scrollTop = box.scrollHeight;
}

function pickDefault(list) {
  const waiting = list.find((task) => hudState(task) === "waiting");
  if (waiting) return waiting.key;
  const working = list.find((task) => hudState(task) === "working");
  if (working) return working.key;
  return list[0]?.key ?? null;
}

function render() {
  const list = tasks();
  if (!list.some((task) => task.key === selected)) selected = pickDefault(list);
  renderQueue(list);
  renderChat(list);
  updateBoard(boardModel, selected);
}

async function api(pathname, { method = "GET", body } = {}) {
  const res = await fetch(pathname, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

async function refresh() {
  try {
    const [data, board] = await Promise.all([
      api("/api/pipeline"),
      api("/api/subtasks").catch(() => ({ columns: [], cards: [] })),
    ]);
    model = {
      columns: data.columns ?? {},
      approvals: data.approvals ?? [],
    };
    boardModel = {
      columns: board.columns ?? [],
      cards: board.cards ?? [],
    };
    render();
  } catch (err) {
    if (status) {
      status.hidden = false;
      status.textContent = `Pipeline error: ${err.message}`;
    }
  }
}

async function decide(key, id, accept) {
  const path = accept
    ? `/api/approvals/${encodeURIComponent(key)}/${encodeURIComponent(id)}/accept`
    : `/api/approvals/${encodeURIComponent(key)}/${encodeURIComponent(id)}/reject`;
  await api(path, { method: "POST", body: {} });
  await refresh();
}

queueToggle?.addEventListener("click", () => {
  setQueueCollapsed(!queueEl.classList.contains("collapsed"));
});

window.addEventListener("jarvis:hold-task", async (event) => {
  const key = event.detail?.key;
  if (!key) return;
  const holdNext = Boolean(event.detail?.holdNext);
  try {
    await api(`/api/tasks/${encodeURIComponent(key)}/hold`, {
      method: "POST",
      body: { holdNext },
    });
    await refresh();
  } catch (err) {
    if (status) status.textContent = err.message;
  }
});

window.addEventListener("jarvis:select-task", (event) => {
  const key = event.detail?.key;
  if (!key) return;
  selected = key;
  render();
  if (event.detail?.openPipeline) {
    window.dispatchEvent(new CustomEvent("jarvis:run", { detail: { runPane: "pipeline" } }));
  }
});

document.body.addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-chat]");
  if (!form) return;
  event.preventDefault();
  const text = String(new FormData(form).get("text") || "").trim();
  if (!text || !form.dataset.chat) return;
  try {
    await api(`/api/tasks/${encodeURIComponent(form.dataset.chat)}/message`, {
      method: "POST",
      body: { text },
    });
    await refresh();
    document.querySelector(".chat-form input")?.focus();
  } catch (err) {
    if (status) status.textContent = err.message;
  }
});

document.body.addEventListener("click", async (event) => {
  if (event.target.closest("[data-toggle-debug]")) {
    showDebug = !showDebug;
    render();
    return;
  }
  const holdTask = event.target.closest("[data-hold-task]");
  if (holdTask?.dataset.holdTask) {
    event.preventDefault();
    event.stopPropagation();
    const key = holdTask.dataset.holdTask;
    try {
      const current = tasks().find((task) => task.key === key);
      await api(`/api/tasks/${encodeURIComponent(key)}/hold`, {
        method: "POST",
        body: { holdNext: !current?.holdNext },
      });
      await refresh();
    } catch (err) {
      if (status) status.textContent = err.message;
    }
    return;
  }
  const accept = event.target.closest("[data-accept]");
  if (accept) {
    await decide(accept.dataset.accept, accept.dataset.id, true);
    return;
  }
  const reject = event.target.closest("[data-reject]");
  if (reject) {
    await decide(reject.dataset.reject, reject.dataset.id, false);
    return;
  }
  const mockCi = event.target.closest("[data-mock-ci]");
  if (mockCi) {
    await api(`/api/mock/prs/${encodeURIComponent(mockCi.dataset.mockCi)}/ci`, {
      method: "POST",
      body: { ci: mockCi.dataset.ci },
    });
    await api("/api/tick", { method: "POST", body: {} });
    await refresh();
    return;
  }
  const mockComment = event.target.closest("[data-mock-comment]");
  if (mockComment) {
    const body = window.prompt("Reviewer comment", "Please rename this");
    if (!body) return;
    await api(`/api/mock/prs/${encodeURIComponent(mockComment.dataset.mockComment)}/comment`, {
      method: "POST",
      body: { body },
    });
    await api("/api/tick", { method: "POST", body: {} });
    await refresh();
    return;
  }
  const mockBehind = event.target.closest("[data-mock-behind]");
  if (mockBehind) {
    await api(`/api/mock/prs/${encodeURIComponent(mockBehind.dataset.mockBehind)}/behind`, {
      method: "POST",
      body: { behind: true },
    });
    await api("/api/tick", { method: "POST", body: {} });
    await refresh();
    return;
  }
  const mockApproved = event.target.closest("[data-mock-approved]");
  if (mockApproved) {
    await api(`/api/mock/prs/${encodeURIComponent(mockApproved.dataset.mockApproved)}/approved`, {
      method: "POST",
      body: { approved: true },
    });
    await api("/api/tick", { method: "POST", body: {} });
    await refresh();
    return;
  }
  const mockJira = event.target.closest("[data-mock-jira]");
  if (mockJira) {
    const body = window.prompt("Tracker reply", "Use ISO-8601 for dates.");
    if (!body) return;
    await api(`/api/mock/issues/${encodeURIComponent(mockJira.dataset.mockJira)}/comment`, {
      method: "POST",
      body: { body },
    });
    await api("/api/tick", { method: "POST", body: {} });
    await refresh();
    return;
  }
  const tickBtn = event.target.closest("[data-tick]");
  if (tickBtn) {
    await api("/api/tick", { method: "POST", body: {} });
    await refresh();
    return;
  }
  const blip = event.target.closest("[data-key]");
  if (blip?.dataset.key) {
    selected = blip.dataset.key;
    render();
  }
});

applyQueueCollapsed(isQueueCollapsed());
if (status) {
  status.hidden = true;
  status.textContent = "";
}
refresh();
setInterval(refresh, 8000);
