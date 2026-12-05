import { updateBoard } from "./board.js";
import {
  bindChatView,
  clearDecisionError,
  renderChat,
  setDecisionError,
} from "./chat.js";
import { createClients, loadShellConfig } from "./config.js";

const QUEUE_COLLAPSED_KEY = "jarvis.taskQueue.collapsed";

function showFatal(message) {
  document.body.classList.remove("shell-booting");
  document.body.innerHTML = `<main class="shell-fatal" role="alert"><h1>Shell unavailable</h1><p>${escapeHtml(message)}</p></main>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function boot() {
  const { config, error } = await loadShellConfig();
  if (error || !config) {
    showFatal(error?.message || "Missing shell configuration");
    return;
  }

  window.__SHELL_CONFIG__ = config;
  document.body.dataset.readOnly = config.readOnly ? "1" : "0";
  document.body.classList.toggle("shell-readonly", config.readOnly);

  applyFeatureFlags(config.features);

  if (!config.features.board && !config.features.chat) {
    showFatal("No shell features enabled in /shell-config.json");
    return;
  }

  const { board: boardClient, chat: chatClient } = createClients(config);

  let selectedCardKey = null;
  let boardState = { status: "loading", error: null, payload: null, initial: true };
  let chatModel = chatClient.getModel();

  const status = document.getElementById("status");
  const queueEl = document.getElementById("task-queue");
  const queueBody = document.getElementById("task-queue-body");
  const queueToggle = document.getElementById("task-queue-toggle");

  /** Side queue from already-fetched board cards — never a second pipeline source. */
  function queueCards() {
    return [...(boardState.payload?.cards ?? [])].sort((a, b) => {
      const ta = Date.parse(a.updatedAt ?? 0) || 0;
      const tb = Date.parse(b.updatedAt ?? 0) || 0;
      return ta - tb;
    });
  }

  function renderQueue() {
    if (!queueBody) return;
    if (boardState.status === "error") {
      queueBody.innerHTML = `<p class="sub">Queue unavailable: ${escapeHtml(boardState.error?.message || "Board source failed")}</p>`;
      return;
    }
    if (boardState.status === "loading" && boardState.initial) {
      queueBody.innerHTML = `<p class="sub">Loading…</p>`;
      return;
    }
    const cards = queueCards();
    if (!cards.length) {
      queueBody.innerHTML = `<p class="sub">empty</p>`;
      return;
    }
    const byPhase = new Map();
    for (const card of cards) {
      const phase = card.phase || "open";
      if (!byPhase.has(phase)) byPhase.set(phase, []);
      byPhase.get(phase).push(card);
    }
    queueBody.innerHTML = [...byPhase.entries()]
      .map(([phase, group]) => {
        const rows = group
          .map((card) => {
            const on = card.key === selectedCardKey ? "on" : "";
            const label = card.subtask && card.subtask !== "default"
              ? `${card.task}: ${card.subtask}`
              : card.task;
            return `<div class="task-row ${on}">
              <button type="button" class="task-pick ${on}" data-card-key="${escapeHtml(card.key)}">
                ${escapeHtml(label)} ${escapeHtml(card.title ?? "")}
                <span>${escapeHtml(phase)}${card.assigned === null ? " · unchecked" : ""}</span>
              </button>
            </div>`;
          })
          .join("");
        return `<h3>${escapeHtml(String(phase).toUpperCase())}</h3>${rows}`;
      })
      .join("");
  }

  function pickDefaultCard() {
    const cards = boardState.payload?.cards ?? [];
    if (selectedCardKey && cards.some((c) => c.key === selectedCardKey)) return selectedCardKey;
    return cards[0]?.key ?? selectedCardKey;
  }

  function render() {
    renderQueue();
    if (config.features.board) updateBoard(boardState, selectedCardKey);
    if (config.features.chat) renderChat(chatModel);
  }

  async function selectCard(cardKey, { openChat = false } = {}) {
    if (!config.features.chat) return;
    selectedCardKey = cardKey || null;
    chatModel = await chatClient.selectCard(selectedCardKey);
    render();
    if (openChat) {
      window.dispatchEvent(new CustomEvent("jarvis:run", { detail: { runPane: "pipeline" } }));
    }
  }

  async function refreshBoard() {
    if (!config.features.board) return;
    boardState = await boardClient.refresh();
    if (!selectedCardKey && config.features.chat) {
      selectedCardKey = pickDefaultCard();
      if (selectedCardKey) chatModel = await chatClient.selectCard(selectedCardKey);
    }
    render();
  }

  boardClient.subscribe((state) => {
    boardState = state;
    if (config.features.board) updateBoard(boardState, selectedCardKey);
    renderQueue();
  });

  chatClient.subscribe((model) => {
    chatModel = model;
    if (config.features.chat) renderChat(chatModel);
  });

  if (config.features.chat) {
    bindChatView(document.getElementById("view-chat"), {
      rerender: () => renderChat(chatModel),
      sendMessage: async (text) => {
        try {
          chatModel = await chatClient.sendMessage(text);
          renderChat(chatModel);
        } catch (err) {
          if (status) {
            status.hidden = false;
            status.textContent = err.message;
          }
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
      },
      loadOlder: async () => {
        chatModel = await chatClient.loadOlder();
        renderChat(chatModel);
      },
      reconnect: async () => {
        if (chatClient.reconnect) chatModel = await chatClient.reconnect();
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
    });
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

  queueToggle?.addEventListener("click", () => {
    const next = !queueEl.classList.contains("collapsed");
    applyQueueCollapsed(next);
    try {
      localStorage.setItem(QUEUE_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  });

  window.addEventListener("jarvis:select-card", (event) => {
    const cardKey = event.detail?.cardKey;
    if (!cardKey) return;
    selectCard(cardKey, { openChat: Boolean(event.detail?.openPipeline) });
  });

  window.addEventListener("jarvis:card-action", async (event) => {
    const { cardKey, actionId } = event.detail ?? {};
    if (!cardKey || !actionId || config.readOnly) return;
    const result = await boardClient.runAction(cardKey, actionId);
    if (!result.ok && status) {
      status.hidden = false;
      status.textContent = result.error?.message || "Action failed";
    }
    boardState = boardClient.getSnapshot();
    render();
  });

  window.addEventListener("jarvis:board-retry", () => {
    refreshBoard();
  });

  document.body.addEventListener("click", async (event) => {
    const blip = event.target.closest("[data-card-key]");
    if (blip?.dataset.cardKey) {
      await selectCard(blip.dataset.cardKey);
    }
  });

  applyQueueCollapsed(isQueueCollapsed());
  if (status) {
    status.hidden = true;
    status.textContent = "";
  }
  if (config.readOnly) {
    const banner = document.createElement("p");
    banner.className = "shell-readonly-banner";
    banner.setAttribute("role", "status");
    banner.textContent = "Read-only host profile";
    document.querySelector(".shell-top")?.appendChild(banner);
  }

  await refreshBoard();
  setInterval(refreshBoard, 8000);
  document.body.classList.remove("shell-booting");
  document.getElementById("shell-boot")?.setAttribute("hidden", "");
}

function applyFeatureFlags(features) {
  const runNav = document.getElementById("run-actions");
  runNav?.querySelectorAll("[data-run]").forEach((btn) => {
    const pane = btn.dataset.run;
    const enabled =
      (pane === "board" && features.board) ||
      (pane === "pipeline" && features.chat) ||
      (pane === "sessions" && features.sessions);
    btn.hidden = !enabled;
    if (!enabled) btn.setAttribute("aria-hidden", "true");
  });
  const orbitBtn = document.querySelector('[data-mode="orbit"]');
  if (orbitBtn) {
    orbitBtn.hidden = !features.orbit;
    if (!features.orbit) orbitBtn.setAttribute("aria-hidden", "true");
  }
  const gear = document.getElementById("run-settings-gear");
  if (gear) {
    gear.hidden = !features.settings;
    if (!features.settings) gear.setAttribute("aria-hidden", "true");
  }
  if (!features.sessions) {
    document.getElementById("run-sessions")?.setAttribute("hidden", "");
  }
  if (!features.orbit) {
    document.getElementById("pane-orbit")?.setAttribute("hidden", "");
    const frame = document.getElementById("orbit-frame");
    if (frame) {
      frame.removeAttribute("src");
      frame.dataset.disabled = "1";
    }
  }
  if (!features.board) {
    document.getElementById("run-board")?.setAttribute("hidden", "");
  }
  if (!features.chat) {
    document.getElementById("run-pipeline")?.setAttribute("hidden", "");
  }
  // Block direct URL init for disabled panes via shell chrome event.
  window.__SHELL_FEATURES__ = features;
}

boot().catch((err) => showFatal(err.message || String(err)));
