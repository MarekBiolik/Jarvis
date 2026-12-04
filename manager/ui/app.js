import { updateBoard } from "./board.js";
import {
  bindChatView,
  clearDecisionError,
  renderChat,
  setDecisionError,
} from "./chat.js";
import { createClients, SOURCE_MODE } from "./config.js";
import { apiJson } from "./lib/http.js";

const PHASES = [
  { id: "open", title: "OPEN", hint: "analysis · plan" },
  { id: "implement", title: "IMPLEMENT", hint: "code · draft PR" },
  { id: "verify", title: "VERIFY", hint: "self-review · CI" },
  { id: "maintain", title: "MAINTAIN", hint: "comments · approvals" },
  { id: "merged", title: "MERGED", hint: "shipped" },
];

const QUEUE_COLLAPSED_KEY = "jarvis.taskQueue.collapsed";

const { board: boardClient, chat: chatClient, mode } = createClients(SOURCE_MODE);

let selectedCardKey = null;
let queueModel = { columns: {}, approvals: [], error: null };
let boardState = { status: "loading", error: null, payload: null, initial: true };
let chatModel = chatClient.getModel();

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
    (queueModel.columns[phase.id] ?? []).map((task) => ({ ...task, phase: phase.id })),
  );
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

function selectedTaskFromCard() {
  const card = boardState.payload?.cards?.find((c) => c.key === selectedCardKey);
  return card?.task ?? chatModel.target?.task ?? null;
}

function attentionList(list) {
  const selectedTask = selectedTaskFromCard();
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
          <div class="task-row ${task.key === selectedTask ? "on" : ""} ${paused ? "paused" : ""}">
            <button type="button" class="task-pick ${task.key === selectedTask ? "on" : ""}" data-task-key="${escapeHtml(task.key)}">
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
  const extra = queueModel.error
    ? `<p class="sub">Queue unavailable: ${escapeHtml(queueModel.error.message)}</p>`
    : "";
  queueBody.innerHTML = extra + attentionList(list);
}

function pickDefaultCard() {
  const cards = boardState.payload?.cards ?? [];
  if (selectedCardKey && cards.some((c) => c.key === selectedCardKey)) return selectedCardKey;
  return cards[0]?.key ?? selectedCardKey;
}

function render() {
  const list = tasks();
  renderQueue(list);
  updateBoard(boardState, selectedCardKey);
  renderChat(chatModel);
}

async function selectCard(cardKey, { openPipeline = false } = {}) {
  selectedCardKey = cardKey || null;
  chatModel = await chatClient.selectCard(selectedCardKey);
  render();
  if (openPipeline) {
    window.dispatchEvent(new CustomEvent("jarvis:run", { detail: { runPane: "pipeline" } }));
  }
}

function cardKeyForTask(taskKey) {
  const cards = boardState.payload?.cards ?? [];
  return cards.find((c) => c.task === taskKey)?.key ?? null;
}

async function refreshQueue() {
  if (mode !== "local") {
    queueModel = { columns: {}, approvals: [], error: null };
    return;
  }
  try {
    const data = await apiJson("/api/pipeline");
    queueModel = {
      columns: data.columns ?? {},
      approvals: data.approvals ?? [],
      error: null,
    };
  } catch (err) {
    queueModel = {
      ...queueModel,
      error: { code: err.code || "pipeline_unavailable", message: err.message || String(err) },
    };
  }
}

async function refreshBoardAndQueue() {
  const [nextBoard] = await Promise.all([boardClient.refresh(), refreshQueue()]);
  boardState = nextBoard;
  if (!selectedCardKey) {
    selectedCardKey = pickDefaultCard();
    if (selectedCardKey) {
      chatModel = await chatClient.selectCard(selectedCardKey);
    }
  }
  // SDK mode keeps one live socket — never full-refresh chat on the board poll.
  if (mode === "local" && chatClient.refresh) {
    chatModel = await chatClient.refresh();
  }
  render();
}

async function refreshAll() {
  await refreshBoardAndQueue();
}

boardClient.subscribe((state) => {
  boardState = state;
  updateBoard(boardState, selectedCardKey);
});

chatClient.subscribe((model) => {
  chatModel = model;
  renderChat(chatModel);
});

bindChatView(document.getElementById("view-chat"), {
  rerender: () => renderChat(chatModel),
  sendMessage: async (text) => {
    try {
      chatModel = await chatClient.sendMessage(text);
      renderChat(chatModel);
      if (mode === "local") await refreshQueue();
      renderQueue(tasks());
    } catch (err) {
      if (status) status.textContent = err.message;
    }
  },
  respondDecision: async (payload) => {
    clearDecisionError();
    const result = await chatClient.respondDecision(payload);
    if (!result.ok && result.keptOpen) {
      setDecisionError({
        requestId: result.requestId || payload.requestId,
        message: result.error?.message || "Could not send decision",
      });
    } else {
      clearDecisionError();
    }
    chatModel = chatClient.getModel();
    renderChat(chatModel);
    if (mode === "local") {
      await refreshQueue();
      renderQueue(tasks());
    }
  },
  loadOlder: async () => {
    chatModel = await chatClient.loadOlder();
    renderChat(chatModel);
  },
  reconnect: async () => {
    if (chatClient.reconnect) chatModel = await chatClient.reconnect();
    else chatModel = await chatClient.refresh();
    renderChat(chatModel);
  },
  createSession: async () => {
    await chatClient.createSession();
    chatModel = chatClient.getModel();
    renderChat(chatModel);
  },
  resumeSession: async () => {
    await chatClient.resumeSession();
    chatModel = chatClient.getModel();
    renderChat(chatModel);
  },
  selectSession: async (sessionId) => {
    if (!chatClient.selectSession) return;
    chatModel = await chatClient.selectSession(sessionId);
    renderChat(chatModel);
  },
  simulation: async (command, payload) => {
    if (!chatClient.runSimulation) return;
    await chatClient.runSimulation(command, payload);
    chatModel = chatClient.getModel();
    await refreshQueue();
    render();
  },
});

queueToggle?.addEventListener("click", () => {
  setQueueCollapsed(!queueEl.classList.contains("collapsed"));
});

window.addEventListener("jarvis:select-card", (event) => {
  const cardKey = event.detail?.cardKey;
  if (!cardKey) return;
  selectCard(cardKey, { openPipeline: Boolean(event.detail?.openPipeline) });
});

window.addEventListener("jarvis:card-action", async (event) => {
  const { cardKey, actionId, holdNext } = event.detail ?? {};
  if (!cardKey || !actionId) return;
  const result = await boardClient.runAction(cardKey, actionId, { holdNext });
  if (!result.ok && status) {
    status.hidden = false;
    status.textContent = result.error?.message || "Action failed";
  }
  if (mode === "local") await refreshQueue();
  boardState = boardClient.getSnapshot();
  render();
});

window.addEventListener("jarvis:board-retry", () => {
  refreshAll();
});

document.body.addEventListener("click", async (event) => {
  const holdTask = event.target.closest("[data-hold-task]");
  if (holdTask?.dataset.holdTask) {
    event.preventDefault();
    event.stopPropagation();
    if (mode !== "local") return;
    const key = holdTask.dataset.holdTask;
    try {
      const current = tasks().find((task) => task.key === key);
      await apiJson(`/api/tasks/${encodeURIComponent(key)}/hold`, {
        method: "POST",
        body: { holdNext: !current?.holdNext },
      });
      await refreshAll();
    } catch (err) {
      if (status) status.textContent = err.message;
    }
    return;
  }
  const blip = event.target.closest("[data-task-key]");
  if (blip?.dataset.taskKey) {
    const taskKey = blip.dataset.taskKey;
    const cardKey = cardKeyForTask(taskKey) || taskKey;
    await selectCard(cardKey);
  }
});

applyQueueCollapsed(isQueueCollapsed());
if (status) {
  status.hidden = true;
  status.textContent = "";
}
refreshAll();
setInterval(refreshBoardAndQueue, 8000);
