import {
  boardActionPendingKey,
  boardWritesBlocked,
  markBoardControlBusy,
  boardActionSubmitBody,
  canAutoSubmitBoardAction,
  presentBoardConfirm,
  presentBoardForm,
  presentBoardPreview,
  updateBoard,
} from "./board.js";
import {
  bindChatView,
  clearDecisionError,
  renderChat,
  setDecisionError,
} from "./chat.js";
import { createClients, loadShellConfig } from "./config.js";
import { runPreviewActionFlow } from "./lib/board-action-flow.js";
import {
  AGENT_STATE_TINT,
  PHASE_LABEL,
  PHASE_TINT,
  compareByAgentState,
  makeRequestId,
  mapPhaseAlias,
  normalizeAgentState,
  sameOriginChatPath,
} from "./lib/board-contract.js";

const AGENT_STATE_LABEL = {
  error: "ERROR",
  waiting: "WAITING",
  working: "WORKING",
  idle: "IDLE",
  hold: "HOLD",
  offline: "OFF",
};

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
  const initialChatKey = location.pathname === "/chat"
    ? new URLSearchParams(location.search).get("key") : null;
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
  let selectionSerial = 0;
  let boardState = { status: "loading", error: null, payload: null, initial: true };
  let chatModel = chatClient.getModel();

  const status = document.getElementById("status");
  const queueEl = document.getElementById("task-queue");
  const queueBody = document.getElementById("task-queue-body");
  const queueToggle = document.getElementById("task-queue-toggle");

  /** Side queue from already-fetched board cards — never a second pipeline source. */
  function queueCards() {
    return [...(boardState.payload?.cards ?? [])].sort(compareByAgentState);
  }

  function renderQueue() {
    if (!queueBody) return;
    const focused = queueBody.contains(document.activeElement)
      ? { key: document.activeElement.dataset.cardKey, session: document.activeElement.dataset.sessionId }
      : null;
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
    const byAgent = new Map();
    const attention = new Map();
    for (const card of cards) {
      for (const session of card.recoveryAttention ?? []) {
        const owner = card.chatUrl || card.key;
        const id = `${owner}\u0000${session.id}`;
        if (!attention.has(id)) attention.set(id, { card, session });
      }
      if (card.recoveryAttention?.length) continue;
      const state = normalizeAgentState(card.activity?.state);
      if (!byAgent.has(state)) byAgent.set(state, []);
      byAgent.get(state).push(card);
    }
    const attentionRows = [...attention.values()].map(({ card, session }) => {
      const label = card.subtask && card.subtask !== "default" ? `${card.task}: ${card.subtask}` : card.task;
      const path = sameOriginChatPath(card.chatUrl);
      const owner = path ? new URL(path, location.origin).searchParams.get("key") : card.key;
      const on = owner === selectedCardKey ? "on" : "";
      return `<div class="task-row needs-attention ${on}">
        <button type="button" class="task-pick ${on}" data-card-key="${escapeHtml(card.key)}"
          data-chat-url="${escapeHtml(card.chatUrl || "")}" data-session-id="${escapeHtml(session.id)}">
          ⚠︎ ${escapeHtml(label)} · ${escapeHtml(session.id.slice(0, 8))}
          <span>${escapeHtml(session.reason)}</span>
        </button>
      </div>`;
    }).join("");
    queueBody.innerHTML = (attentionRows ? `<h3 class="attention-heading">NEEDS ATTENTION</h3>${attentionRows}` : "") + [...byAgent.entries()]
      .map(([state, group]) => {
        const stateTint = AGENT_STATE_TINT[state] ?? "";
        const statePaint = stateTint ? ` style="color:${stateTint}"` : "";
        const rows = group
          .map((card) => {
            const phase = mapPhaseAlias(card.phase) || "open";
            const phaseTint = PHASE_TINT[phase] ?? "";
            const phasePaint = phaseTint ? ` style="color:${phaseTint}"` : "";
            const on = card.key === selectedCardKey ? "on" : "";
            const label = card.subtask && card.subtask !== "default"
              ? `${card.task}: ${card.subtask}`
              : card.task;
            return `<div class="task-row ${on}">
              <button type="button" class="task-pick ${on}" data-card-key="${escapeHtml(card.key)}">
                ${escapeHtml(label)} ${escapeHtml(card.title ?? "")}
                <span${phasePaint}>${escapeHtml(PHASE_LABEL[phase] ?? String(phase).toUpperCase())}${card.assigned === null ? " · unchecked" : ""}</span>
              </button>
            </div>`;
          })
          .join("");
        return `<h3${statePaint}>${escapeHtml(AGENT_STATE_LABEL[state] ?? String(state).toUpperCase())}</h3>${rows}`;
      })
      .join("");
    if (focused?.key) {
      [...queueBody.querySelectorAll("[data-card-key]")].find((item) =>
        item.dataset.cardKey === focused.key && item.dataset.sessionId === focused.session)?.focus();
    }
  }

  function pickDefaultCard() {
    const cards = boardState.payload?.cards ?? [];
    if (selectedCardKey && cards.some((c) => c.key === selectedCardKey)) return selectedCardKey;
    return cards[0]?.key ?? selectedCardKey;
  }

  function render() {
    renderQueue();
    if (config.features.board) {
      updateBoard(boardState, selectedCardKey, { readOnly: config.readOnly, previewInMine: config.features.previewInMine });
    }
    if (config.features.chat) renderChat(chatModel);
  }

  function showActionError(result) {
    if (!status || result?.ok) return;
    status.hidden = false;
    status.textContent = result?.error?.message || "Action failed";
  }

  function writesAllowed() {
    return !config.readOnly && !boardWritesBlocked() && boardState.status !== "error";
  }

  function followChatUrl(raw) {
    const path = sameOriginChatPath(raw);
    if (!path) return false;
    location.assign(path);
    return true;
  }

  async function afterBoardWrite(result) {
    boardState = boardClient.getSnapshot();
    publishBoardSnapshot(boardState);
    render();
    const chatUrl = result?.data?.chatUrl;
    if (chatUrl) await selectCard(null, { openChat: true, chatUrl });
  }

  async function selectCard(
    cardKey,
    { openChat = false, sessionId = null, chatUrl = null } = {},
  ) {
    if (chatUrl) {
      const path = sameOriginChatPath(chatUrl);
      if (path && config.features.chat) {
        const target = new URL(path, location.origin);
        const key = target.pathname === "/chat" ? target.searchParams.get("key") : null;
        if (key) cardKey = key;
        else if (followChatUrl(path)) return;
      } else if (followChatUrl(path)) return;
    }
    if (!config.features.chat) return;
    const serial = ++selectionSerial;
    selectedCardKey = cardKey || null;
    chatModel = await chatClient.selectCard(selectedCardKey);
    if (serial !== selectionSerial) return;
    if (sessionId && chatClient.selectSession) {
      chatModel = await chatClient.selectSession(sessionId);
      if (serial !== selectionSerial) return;
    }
    render();
    if (openChat) {
      window.dispatchEvent(new CustomEvent("jarvis:run", { detail: { runPane: "pipeline" } }));
    }
  }

  function publishBoardSnapshot(snapshot) {
    window.__SHELL_BOARD_SNAPSHOT__ = snapshot;
    window.dispatchEvent(
      new CustomEvent("jarvis:board-snapshot", { detail: snapshot }),
    );
  }

  async function refreshBoard() {
    if (!config.features.board) {
      publishBoardSnapshot({
        status: "error",
        error: { message: "board feature disabled" },
        payload: null,
      });
      return;
    }
    boardState = await boardClient.refresh();
    publishBoardSnapshot(boardState);
    if (!selectedCardKey && config.features.chat) {
      selectedCardKey = pickDefaultCard();
      if (selectedCardKey) chatModel = await chatClient.selectCard(selectedCardKey);
    }
    render();
  }

  boardClient.subscribe((next) => {
    boardState = next;
    publishBoardSnapshot(boardState);
    if (config.features.board) {
      updateBoard(boardState, selectedCardKey, { readOnly: config.readOnly, previewInMine: config.features.previewInMine });
    }
    renderQueue();
  });

  chatClient.subscribe((model) => {
    chatModel = model;
    if (config.features.chat) renderChat(chatModel);
  });

  if (config.features.chat) {
    bindChatView(document.getElementById("view-chat"), {
      rerender: () => renderChat(chatModel),
      getDecision: (requestId) => chatModel.decisions?.find((decision) => decision.requestId === requestId),
      sendMessage: async (text) => {
        try {
          chatModel = await chatClient.sendMessage(text);
          return true;
        } catch (err) {
          if (status) {
            status.hidden = false;
            status.textContent = err.message;
          }
          return false;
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
      createSession: (tier) => chatOperation(() => chatClient.createSession({ tier })),
      resumeSession: () => chatOperation(() => chatClient.resumeSession()),
      setTier: (tier) => chatOperation(() => chatClient.setTier(tier)),
      answerRecovery: (id, generation, answer) => chatOperation(() => chatClient.answerRecovery(id, generation, answer)),
      selectSession: async (sessionId) => {
        if (!chatClient.selectSession) return;
        chatModel = await chatClient.selectSession(sessionId);
        renderChat(chatModel);
      },
    });
  }

  let chatOperationPending = false;
  async function chatOperation(operation) {
    if (chatOperationPending) return;
    chatOperationPending = true;
    try {
      const result = await operation();
      if (result?.ok === false) throw new Error(result.error?.message || "Chat action failed");
    } catch (err) {
      if (status) {
        status.hidden = false;
        status.textContent = err.message;
      }
    } finally {
      chatOperationPending = false;
    }
    chatModel = chatClient.getModel();
    renderChat(chatModel);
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
    if (!cardKey && !event.detail?.chatUrl) return;
    selectCard(cardKey, {
      openChat: Boolean(event.detail?.openPipeline),
      sessionId: event.detail?.sessionId ?? null,
      chatUrl: event.detail?.chatUrl ?? null,
    });
  });

  window.addEventListener("jarvis:card-action", async (event) => {
    const { cardKey, actionId, action, control } = event.detail ?? {};
    if (!cardKey || !actionId || !writesAllowed()) return;
    const pendingKey = boardActionPendingKey(cardKey, actionId);
    markBoardControlBusy(control, true, pendingKey);
    try {
      if (action?.confirm) {
        const ok = await presentBoardConfirm(action.confirm);
        if (!ok) return;
      }
      if (Array.isArray(action?.fields) && action.fields.length) {
        const submitted = await presentBoardForm(action, {
          onConfirm: async (fields, { requestId }) => {
            const body = { ...fields };
            if (action.requiresRequestId) body.requestId = requestId;
            const result = await boardClient.runAction(cardKey, actionId, {
              body,
            });
            if (result.ok) {
              await afterBoardWrite(result);
              return { ok: true };
            }
            return result;
          },
        });
        if (!submitted) return;
        return;
      }
      if (action?.flow === "preview") {
        const result = await runPreviewActionFlow({
          preview: () =>
            boardClient.runAction(cardKey, actionId, {
              body: { stage: "preview" },
            }),
          execute: (token) =>
            boardClient.runAction(cardKey, actionId, {
              body: { stage: "execute", token },
            }),
          confirm: presentBoardPreview,
        });
        showActionError(result);
        if (result.ok && result.wrote) await afterBoardWrite(result);
        return;
      }
      // Toggle: POST desired next state from host-declared state (only host stores it).
      const nextBody =
        action?.kind === "toggle"
          ? { state: !action.state }
          : action?.requiresRequestId
            ? { actionId, requestId: makeRequestId() }
            : { actionId };
      const result = await boardClient.runAction(cardKey, actionId, {
        body: nextBody,
      });
      showActionError(result);
      if (result.ok) await afterBoardWrite(result);
    } finally {
      markBoardControlBusy(control, false, pendingKey);
    }
  });

  window.addEventListener("jarvis:notice-action", async (event) => {
    const { noticeId, actionId, action, control } = event.detail ?? {};
    if (!noticeId || !actionId || !writesAllowed()) return;
    const pendingKey = boardActionPendingKey(`notice:${noticeId}`, actionId);
    markBoardControlBusy(control, true, pendingKey);
    try {
      if (action?.confirm) {
        const ok = await presentBoardConfirm(action.confirm);
        if (!ok) return;
      }
      const body = action?.requiresRequestId
        ? { requestId: makeRequestId() }
        : {};
      const result = await boardClient.runNoticeAction(noticeId, actionId, {
        body,
      });
      showActionError(result);
      if (result.ok) await afterBoardWrite(result);
    } finally {
      markBoardControlBusy(control, false, pendingKey);
    }
  });

  window.addEventListener("jarvis:board-form-action", async (event) => {
    const { actionId, action, control, autoSubmit } = event.detail ?? {};
    if (!actionId || !writesAllowed()) return;
    const pendingKey = boardActionPendingKey("board", actionId);
    markBoardControlBusy(control, true, pendingKey);
    try {
      if (
        autoSubmit &&
        Array.isArray(action?.fields) &&
        action.fields.length &&
        canAutoSubmitBoardAction(action)
      ) {
        const body = boardActionSubmitBody(action);
        if (action.requiresRequestId) body.requestId = makeRequestId();
        const result = await boardClient.runBoardAction(actionId, { body });
        showActionError(result);
        if (result.ok) await afterBoardWrite(result);
        return;
      }
      if (Array.isArray(action?.fields) && action.fields.length) {
        const submitted = await presentBoardForm(action, {
          onConfirm: async (fields, { requestId }) => {
            const body = { ...fields };
            if (action.requiresRequestId) body.requestId = requestId;
            const result = await boardClient.runBoardAction(actionId, { body });
            if (result.ok) {
              await afterBoardWrite(result);
              return { ok: true };
            }
            return result;
          },
        });
        if (!submitted) return;
        return;
      }
      if (action?.confirm) {
        const ok = await presentBoardConfirm(action.confirm);
        if (!ok) return;
      }
      const body = action?.requiresRequestId
        ? { requestId: makeRequestId() }
        : {};
      const result = await boardClient.runBoardAction(actionId, { body });
      showActionError(result);
      if (result.ok) await afterBoardWrite(result);
    } finally {
      markBoardControlBusy(control, false, pendingKey);
    }
  });

  window.addEventListener("jarvis:board-retry", () => {
    refreshBoard();
  });

  document.body.addEventListener("click", async (event) => {
    const blip = event.target.closest("[data-card-key]");
    if (blip?.dataset.cardKey) {
      await selectCard(blip.dataset.cardKey, {
        chatUrl: blip.dataset.chatUrl || null,
        sessionId: blip.dataset.sessionId || null,
        openChat: Boolean(blip.dataset.sessionId),
      });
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

  if (config.features.chat && initialChatKey) await selectCard(initialChatKey);
  await refreshBoard();
  setInterval(() => {
    void refreshBoard();
    if (config.features.chat && selectedCardKey) void chatClient.refresh();
  }, 8000);
}

function applyFeatureFlags(features) {
  const runNav = document.getElementById("run-actions");
  runNav?.querySelectorAll("[data-run]").forEach((btn) => {
    const pane = btn.dataset.run;
    const enabled =
      (pane === "board" && features.board) ||
      (pane === "pipeline" && features.chat) ||
      (pane === "sessions" && features.sessions) ||
      (pane === "workbench" && features.workbench);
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
    gear.hidden = !features.settings && !features.automation;
    if (gear.hidden) gear.setAttribute("aria-hidden", "true");
  }
  if (!features.sessions) {
    document.getElementById("run-sessions")?.setAttribute("hidden", "");
  }
  if (!features.workbench) {
    document.getElementById("run-workbench")?.setAttribute("hidden", "");
  }
  const frame = document.getElementById("orbit-frame");
  if (!features.orbit) {
    document.getElementById("pane-orbit")?.setAttribute("hidden", "");
    if (frame) {
      frame.removeAttribute("src");
      frame.dataset.disabled = "1";
    }
  } else if (frame && !frame.getAttribute("src")) {
    delete frame.dataset.disabled;
    frame.setAttribute("src", "/orbit/?embed=1");
  }
  if (!features.board) {
    document.getElementById("run-board")?.setAttribute("hidden", "");
  }
  if (!features.chat) {
    document.getElementById("run-pipeline")?.setAttribute("hidden", "");
  }
  // Publish before board fetch so Cold Start can skip Orbit when disabled.
  window.__SHELL_FEATURES__ = features;
  window.dispatchEvent(new CustomEvent("jarvis:features", { detail: features }));
}

boot().catch((err) => showFatal(err.message || String(err)));
