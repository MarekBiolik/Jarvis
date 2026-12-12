import {
  createGenerationGate,
  emptyChatModel,
} from "../lib/chat-contract.js";
import { apiJson, wsUrl } from "../lib/http.js";
import {
  agentKey,
  decisionsFromSnapshot,
  eventsToMessages,
  isSdkSession,
  mergeEventsById,
  primaryStreaming,
} from "../lib/sdk-chat-map.js";

/**
 * Chat client for the real session SDK contract.
 * Paths are relative to the shell origin. Writes use writeIntent header.
 */
export function createSdkChatClient({
  paths = {
    target: "/api/chat/target",
    history: "/api/chat/history",
    create: "/api/chat/session/create",
    resume: "/api/chat/session/resume",
    legacyResume: "/api/agent/resume",
    ws: "/api/chat/session-ws",
    legacyWs: "/api/chat/ws",
    recovery: "/api/chat/recovery-answer",
  },
  writeIntent = { name: "X-Board-Intent", value: "1" },
  readOnly = false,
  previewInMine = false,
  WebSocketImpl = globalThis.WebSocket,
} = {}) {
  const gate = createGenerationGate();
  const listeners = new Set();
  let cardKey = null;
  let model = emptyChatModel();
  let socket = null;
  let socketKey = null;
  let socketSessionId = null;
  let socketGeneration = null;
  let sawReady = false;
  /** @type {object[]} raw SDK events, deduped by event.id */
  let rawEvents = [];
  let knownEventIds = new Set();
  let viewingArchiveId = null;
  let historyGeneration = null;
  let targetMeta = null;
  let cardPreview = false;
  let refreshSerial = 0;
  let legacyTruncated = false;

  function emit() {
    for (const fn of listeners) fn(model);
  }

  function setModel(patch) {
    model = { ...model, ...patch };
    emit();
  }

  function rebuildTranscript() {
    const messages = eventsToMessages(rawEvents);
    const open = new Map();
    const lastFinalIndex = new Map();
    rawEvents.forEach((event, i) => {
      if (event?.type === "assistant.message") {
        lastFinalIndex.set(agentKey(event.agentId), i);
      }
    });
    rawEvents.forEach((event, i) => {
      if (event?.type !== "assistant.message_delta") return;
      const aKey = agentKey(event.agentId);
      const after = lastFinalIndex.has(aKey) ? i > lastFinalIndex.get(aKey) : true;
      if (!after) return;
      open.set(aKey, (open.get(aKey) ?? "") + String(event.data?.deltaContent ?? ""));
    });
    return {
      messages: legacyTruncated
        ? [{ id: "legacy-history-warning", role: "system",
             text: "Only the latest events of this legacy session are available." }, ...messages]
        : messages,
      streaming: primaryStreaming(new Map([...open].filter(([, text]) => text.trim()))),
    };
  }

  function ingestEvents(incoming, { prepend = false } = {}) {
    const list = Array.isArray(incoming) ? incoming : incoming ? [incoming] : [];
    const fresh = [];
    for (const event of list) {
      if (!event || typeof event !== "object") continue;
      const eid = event.id != null ? String(event.id) : null;
      if (!eid) continue;
      if (knownEventIds.has(eid)) continue;
      knownEventIds.add(eid);
      fresh.push(event);
    }
    if (!fresh.length) return false;
    rawEvents = prepend
      ? mergeEventsById(fresh, rawEvents)
      : mergeEventsById(rawEvents, fresh);
    return true;
  }

  function closeSocket() {
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    }
    socket = null;
    socketKey = null;
    socketSessionId = null;
    socketGeneration = null;
    sawReady = false;
  }

  function canWrite() {
    if (readOnly) return false;
    return Boolean(
      model.session?.id &&
        !model.session.readOnly &&
        !viewingArchiveId &&
        model.status === "ready" &&
        sawReady &&
        socket &&
        socketSessionId === model.session.id &&
        String(socketGeneration ?? "") === String(model.session.generation ?? ""),
    );
  }

  function sendFrame(frame) {
    if (!canWrite()) {
      throw new Error("Session connection is not ready");
    }
    socket.send(JSON.stringify(frame));
  }

  function applySnapshot(snap, token) {
    if (!gate.isCurrent(token)) return;
    if (!snap || typeof snap !== "object") return;
    const sessionId = model.session?.id ?? snap.sessionId ?? null;
    const decisions = decisionsFromSnapshot(snap, sessionId).map((decision) => ({
      ...decision, generation: model.session?.generation ?? null,
    }));
    const next = {
      decisions, tier: snap.tier ?? null,
      submittingRequestId: decisions.some((decision) => decision.requestId === model.submittingRequestId)
        ? model.submittingRequestId : null,
    };
    if (snap.busy != null) {
      next.session = model.session
        ? { ...model.session, status: snap.busy ? "working" : model.session.status }
        : model.session;
    }
    if (typeof snap.plan === "string" || snap.plan === null) {
      next.planText = snap.plan;
    }
    setModel(next);
  }

  function handleSocketMessage(raw, token) {
    if (!gate.isCurrent(token)) return;
    let data;
    try {
      data = JSON.parse(String(raw || ""));
    } catch {
      return;
    }
    if (data.type === "ready") {
      if (data.sessionId != null && model.session?.id && String(data.sessionId) !== String(model.session.id)) {
        return;
      }
      sawReady = true;
      legacyTruncated = model.session?.backend === "legacy" && data.historyTruncated === true;
      const patch = {
        status: model.session?.readOnly ? "readonly" : "ready",
        error: null,
      };
      if (legacyTruncated) patch.messages = rebuildTranscript().messages;
      if (
        model.olderCursor == null &&
        data.historyCursor != null &&
        data.historyTruncated
      ) {
        patch.olderCursor = data.historyCursor;
      }
      setModel(patch);
      return;
    }
    if (data.type === "snapshot") {
      const { type: _t, ...fields } = data;
      applySnapshot(fields, token);
      return;
    }
    if (data.type === "event") {
      const event = data.event;
      if (!ingestEvents([event])) return;
      const { messages, streaming } = rebuildTranscript();
      if (event?.type === "session.error") {
        setModel({
          status: "error",
          submittingRequestId: null,
          error: {
            code: "session_error",
            message: event.data?.message ?? "Session error",
          },
          messages,
          streaming,
        });
        return;
      }
      setModel({ messages, streaming });
      return;
    }
    if (data.type === "error") {
      setModel({
        status: "error",
        error: {
          code: data.code || "chat_error",
          message: data.message || "Chat error",
        },
      });
    }
  }

  function connectSocket(token) {
    closeSocket();
    const session = model.session;
    if (!cardKey || !session?.id || !WebSocketImpl) return;
    if (viewingArchiveId) return;
    if (session.chat_available === false) {
      setModel({
        status: "unavailable",
        error: {
          code: "chat_unavailable",
          message: "Chat is not available for this session",
        },
      });
      return;
    }
    if (!isSdkSession(session) && session.backend !== "legacy") {
      setModel({
        status: "unavailable",
        error: {
          code: "legacy_unsupported",
          message: "This session backend is not supported in SDK mode",
        },
      });
      return;
    }
    const qs = new URLSearchParams({
      key: cardKey,
      session: session.id,
    });
    if (isSdkSession(session) && session.generation != null) qs.set("generation", String(session.generation));
    setModel({ status: "connecting", error: null });
    try {
      socket = new WebSocketImpl(`${wsUrl(isSdkSession(session) ? paths.ws : paths.legacyWs)}?${qs}`);
      socketKey = `${cardKey}:${session.id}:${session.generation ?? ""}`;
      socketSessionId = session.id;
      socketGeneration = session.generation ?? null;
      const keyAtConnect = socketKey;
      socket.onopen = () => {
        if (!gate.isCurrent(token) || socketKey !== keyAtConnect) return;
      };
      socket.onmessage = (ev) => {
        if (!gate.isCurrent(token) || socketKey !== keyAtConnect) return;
        handleSocketMessage(ev.data, token);
      };
      socket.onerror = () => {
        if (!gate.isCurrent(token) || socketKey !== keyAtConnect) return;
        setModel({
          status: "disconnected",
          error: { code: "ws_error", message: "Connection error" },
        });
      };
      socket.onclose = () => {
        if (!gate.isCurrent(token) || socketKey !== keyAtConnect) return;
        if (sawReady) {
          setModel({
            status: "disconnected",
            error: { code: "ws_closed", message: "Disconnected" },
          });
        } else if (model.status === "connecting") {
          setModel({
            status: "disconnected",
            error: { code: "ws_closed", message: "Disconnected before ready" },
          });
        }
        sawReady = false;
        setModel({ submittingRequestId: null });
      };
    } catch (err) {
      setModel({
        status: "disconnected",
        error: { code: "ws_error", message: err.message || String(err) },
      });
    }
  }

  function mapSession(raw) {
    if (!raw) return null;
    return {
      id: String(raw.id ?? raw.sessionId),
      status: raw.state || raw.status || "idle",
      readOnly: Boolean(raw.readOnly),
      agentId: raw.id ?? null,
      backend: raw.backend ?? null,
      chat_available: raw.chat_available !== false,
      generation: raw.generation ?? null,
      deferred: null,
    };
  }

  function isPreviewCard(card) {
    if (!card || previewInMine) return false;
    if (card.retained === true) return true;
    if (card.assigned === null || card.assigned === undefined) return true;
    return false;
  }

  function workflowCaps(target, preview) {
    const wf = target.workflow ?? {};
    if (readOnly || preview) {
      return { createSession: false, resumeSession: false, simulation: false };
    }
    return {
      createSession: wf.create === true,
      resumeSession: wf.resume === true,
      simulation: false,
    };
  }

  function resetEvents() {
    rawEvents = [];
    knownEventIds = new Set();
    historyGeneration = null;
    legacyTruncated = false;
  }

  async function loadArchive(sessionId, token) {
    viewingArchiveId = sessionId;
    closeSocket();
    resetEvents();
    const histQs = new URLSearchParams({
      key: cardKey,
      session: sessionId,
    });
    try {
      const history = await apiJson(`${paths.history}?${histQs}`);
      if (!gate.isCurrent(token)) return;
      ingestEvents(history.events ?? []);
      const { messages, streaming } = rebuildTranscript();
      const olderCursor = history.hasMore
        ? history.cursor ?? "more"
        : history.cursor ?? null;
      setModel({
        status: "readonly",
        session: {
          ...(model.session ?? {}),
          id: sessionId,
          readOnly: true,
          agentId: sessionId,
          generation: null,
          status: "archived",
          chat_available: false,
        },
        messages,
        streaming,
        olderCursor,
        decisions: [],
        recovery: null,
        error: null,
        capabilities: {
          ...model.capabilities,
          createSession: false,
          resumeSession: false,
        },
      });
    } catch (err) {
      if (!gate.isCurrent(token)) return;
      setModel({
        status: "error",
        messages: [],
        streaming: null,
        olderCursor: null,
        decisions: [],
        error: {
          code: err.code || "history_unavailable",
          message: err.message || String(err),
        },
      });
    }
  }

  async function loadTargetAndHistory(token) {
    if (!cardKey) {
      model = emptyChatModel();
      emit();
      return;
    }
    viewingArchiveId = null;
    resetEvents();
    setModel({
      ...emptyChatModel(),
      draftKey: cardKey,
      status: "loading",
      target: { cardKey, task: null, title: null },
      messages: model.draftKey === cardKey ? model.messages : [],
      olderCursor: model.draftKey === cardKey ? model.olderCursor : null,
      hostSessions: model.draftKey === cardKey ? model.hostSessions : [],
    });
    try {
      const target = await apiJson(
        `${paths.target}?key=${encodeURIComponent(cardKey)}`,
      );
      if (!gate.isCurrent(token)) return;
      targetMeta = target;
      const card = target.card ?? {};
      cardPreview = isPreviewCard(card);
      const session = mapSession(target.session);
      const hostSessions = Array.isArray(target.session_host?.sessions)
        ? target.session_host.sessions
        : [];

      const base = {
        draftKey: cardKey,
        target: {
          cardKey,
          task: card.task ?? null,
          title: card.title ?? null,
          phase: card.phase ?? null,
          project: card.project ?? null,
          repository: card.repository ?? null,
          worktree: card.worktree ?? card.repository ?? null,
          agent: card.agent ?? null,
          assigned: card.assigned === true ? true : card.assigned === false ? false : null,
          retained: card.retained === true,
          preview: cardPreview,
        },
        session,
        hostSessions,
        recovery: readOnly ? null : target.workflow?.recovery_question ?? null,
        capabilities: workflowCaps(target, cardPreview),
        error: null,
      };

      if (!session) {
        setModel({ ...emptyChatModel(), ...base, status: "no_session" });
        return;
      }

      if (session.chat_available === false) {
        if (!isSdkSession(session)) {
          setModel({ ...base, status: "unavailable", messages: [], decisions: [] });
          return;
        }
        const histQs = new URLSearchParams({
          key: cardKey,
          session: session.id,
        });
        try {
          const history = await apiJson(`${paths.history}?${histQs}`);
          if (!gate.isCurrent(token)) return;
          ingestEvents(history.events ?? []);
          const { messages, streaming } = rebuildTranscript();
          setModel({
            ...base,
            status: "readonly",
            session: { ...session, readOnly: true },
            messages,
            streaming,
            olderCursor: history.hasMore ? history.cursor ?? null : history.cursor ?? null,
            decisions: [],
            error: null,
          });
        } catch (err) {
          if (!gate.isCurrent(token)) return;
          setModel({
            ...base,
            status: "error",
            messages: [],
            streaming: null,
            olderCursor: null,
            decisions: [],
            error: {
              code: err.code || "history_unavailable",
              message: err.message || String(err),
            },
          });
        }
        return;
      }

      if (!isSdkSession(session) && session.backend !== "legacy") {
        setModel({
          ...emptyChatModel(),
          ...base,
          status: "unavailable",
          error: {
            code: "legacy_unsupported",
            message: "This session backend is not supported in SDK mode",
          },
        });
        return;
      }

      if (session.backend === "legacy") {
        if (readOnly) {
          setModel({ ...base, status: "unavailable", messages: [], decisions: [],
                     error: { code: "legacy_readonly", message: "Legacy live chat is unavailable in read-only mode" } });
          return;
        }
        setModel({ ...base, status: "connecting", messages: [], decisions: [] });
        connectSocket(token);
        return;
      }

      const histQs = new URLSearchParams({
        key: cardKey,
        session: session.id,
      });
      if (session.generation != null) {
        histQs.set("generation", String(session.generation));
      }
      const history = await apiJson(`${paths.history}?${histQs}`);
      if (!gate.isCurrent(token)) return;
      historyGeneration = session.generation;
      ingestEvents(history.events ?? []);
      const { messages, streaming } = rebuildTranscript();
      const olderCursor = history.hasMore
        ? history.cursor ?? "more"
        : history.cursor ?? null;

      // Host readOnly profile: archive/history only — never open WS.
      if (readOnly) {
        setModel({
          ...base,
          status: "readonly",
          session: session ? { ...session, readOnly: true } : session,
          messages,
          streaming,
          olderCursor,
          decisions: [],
        });
        return;
      }

      setModel({
        ...base,
        status: "connecting",
        messages,
        streaming,
        olderCursor,
        decisions: [],
      });
      connectSocket(token);
    } catch (err) {
      if (!gate.isCurrent(token)) return;
      setModel({
        ...emptyChatModel(),
        draftKey: cardKey,
        status: "error",
        error: {
          code: err.code || "chat_unavailable",
          message: err.message || String(err),
        },
        target: { cardKey, task: null, title: null },
      });
    }
  }

  return {
    kind: "sdk",
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getModel() {
      return model;
    },
    async selectCard(nextCardKey) {
      cardKey = nextCardKey || null;
      const token = gate.bump();
      closeSocket();
      await loadTargetAndHistory(token);
      return model;
    },
    async selectSession(sessionId) {
      if (!cardKey || !sessionId) return model;
      const token = gate.bump();
      const activeId = targetMeta?.session?.id;
      if (sessionId === activeId) {
        viewingArchiveId = null;
        await loadTargetAndHistory(token);
        return model;
      }
      await loadArchive(String(sessionId), token);
      return model;
    },
    async refresh() {
      if (!cardKey) return model;
      const token = gate.current();
      const serial = ++refreshSerial;
      try {
        const target = await apiJson(`${paths.target}?key=${encodeURIComponent(cardKey)}`);
        if (!gate.isCurrent(token) || serial !== refreshSerial) return model;
        const previous = targetMeta?.session;
        const next = target.session;
        const changed = ["id", "backend", "generation", "chat_available"].some(
          (field) => (previous?.[field] ?? null) !== (next?.[field] ?? null),
        );
        if (changed && !viewingArchiveId) {
          await loadTargetAndHistory(gate.bump());
          return model;
        }
        targetMeta = target;
        cardPreview = isPreviewCard(target.card);
        setModel({
          hostSessions: Array.isArray(target.session_host?.sessions) ? target.session_host.sessions : [],
          capabilities: workflowCaps(target, cardPreview),
          recovery: readOnly || viewingArchiveId ? null : target.workflow?.recovery_question ?? null,
          targetError: null,
        });
      } catch (err) {
        if (gate.isCurrent(token) && serial === refreshSerial) {
          setModel({ targetError: err.message || String(err) });
        }
      }
      return model;
    },
    async reconnect() {
      const token = gate.bump();
      closeSocket();
      if (!cardKey) return model;
      if (viewingArchiveId) {
        await loadArchive(viewingArchiveId, token);
        return model;
      }
      await loadTargetAndHistory(token);
      return model;
    },
    async loadOlder() {
      if (!model.olderCursor || !cardKey || !model.session?.id) return model;
      const token = gate.current();
      const qs = new URLSearchParams({
        key: cardKey,
        session: model.session.id,
        cursor: model.olderCursor,
      });
      if (historyGeneration != null) {
        qs.set("generation", String(historyGeneration));
      }
      try {
        const history = await apiJson(`${paths.history}?${qs}`);
        if (!gate.isCurrent(token)) return model;
        ingestEvents(history.events ?? [], { prepend: true });
        const { messages, streaming } = rebuildTranscript();
        setModel({
          messages,
          streaming,
          olderCursor: history.hasMore ? history.cursor ?? null : null,
        });
      } catch (err) {
        if (!gate.isCurrent(token)) return model;
        setModel({
          error: {
            code: err.code || "history_unavailable",
            message: err.message || String(err),
          },
        });
      }
      return model;
    },
    async sendMessage(text) {
      sendFrame({ type: "message", text: String(text || "") });
      return model;
    },
    async setTier(tier) {
      if (!isSdkSession(model.session) || !["standard", "high"].includes(tier)) {
        throw new Error("Fusion tier is unavailable");
      }
      sendFrame({ type: "tier", tier });
      return model;
    },
    async answerRecovery(questionId, generation, answer) {
      const question = model.recovery;
      if (readOnly || viewingArchiveId || !question || question.id !== questionId || !cardKey
          || String(question.generation ?? "") !== String(generation ?? "")) {
        throw new Error("Recovery question is no longer active");
      }
      const token = gate.current();
      await apiJson(paths.recovery, {
        method: "POST",
        body: { key: cardKey, questionId, answer },
        writeIntent,
      });
      if (gate.isCurrent(token)) await loadTargetAndHistory(gate.bump());
      return model;
    },
    async respondDecision(payload) {
      const { requestId } = payload;
      if (model.submittingRequestId) {
        return { ok: false, keptOpen: true, requestId,
                 error: { code: "decision_pending", message: "A decision is already being submitted" } };
      }
      const paintedSessionId =
        payload.sessionId != null && String(payload.sessionId).trim() !== ""
          ? String(payload.sessionId)
          : null;
      if (!paintedSessionId) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: "session_required", message: "Decision sessionId is required" },
        };
      }
      const decision = model.decisions.find((d) => d.requestId === requestId);
      if (!decision) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: "unknown_request", message: "Decision is no longer active" },
        };
      }
      if (decision.sessionId && String(decision.sessionId) !== paintedSessionId) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: "session_mismatch", message: "Decision belongs to another session" },
        };
      }
      if (
        !model.session?.id ||
        paintedSessionId !== String(model.session.id) ||
        viewingArchiveId ||
        paintedSessionId !== String(socketSessionId ?? "") ||
        String(socketGeneration ?? "") !== String(model.session.generation ?? "")
      ) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: "session_mismatch", message: "Session or generation changed" },
        };
      }
      if (String(payload.generation ?? "") !== String(socketGeneration ?? "")) {
        return { ok: false, keptOpen: true, requestId,
                 error: { code: "session_mismatch", message: "Session generation changed" } };
      }
      try {
        if (!canWrite()) {
          return {
            ok: false,
            keptOpen: true,
            requestId,
            error: { code: "not_ready", message: "Connection is not ready" },
          };
        }
        if (decision.kind === "tool_consent") {
          sendFrame({
            type: "permission",
            requestId,
            decision: payload.accept === false ? "deny" : "allow",
          });
        } else if (decision.kind === "agent_question") {
          sendFrame({
            type: "userInput",
            requestId,
            answer: payload.choice ?? payload.text ?? "",
            wasFreeform: Boolean(payload.text && !payload.choice),
          });
        } else if (decision.kind === "form") {
          const action =
            payload.action === "decline" || payload.action === "cancel"
              ? payload.action
              : payload.accept === false
                ? "cancel"
                : "accept";
          sendFrame({
            type: "elicitation",
            requestId,
            action,
            content: payload.fields ?? payload.content ?? {},
          });
        } else if (decision.kind === "plan") {
          sendFrame({
            type: "plan",
            requestId,
            approved: payload.accept !== false && payload.approved !== false,
            selectedAction: payload.selectedAction ?? payload.choice ?? null,
            feedback:
              payload.feedback != null && payload.feedback !== ""
                ? String(payload.feedback)
                : payload.text != null && payload.text !== ""
                  ? String(payload.text)
                  : "",
          });
        } else {
          return {
            ok: false,
            keptOpen: true,
            requestId,
            error: { code: "unsupported", message: `Unsupported decision ${decision.kind}` },
          };
        }
        setModel({ submittingRequestId: requestId });
        return { ok: true, keptOpen: true, pending: true, requestId };
      } catch (err) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: err.code || "decide_failed", message: err.message || String(err) },
        };
      }
    },
    async createSession({ tier = "standard", requestId = globalThis.crypto.randomUUID() } = {}) {
      if (!model.capabilities?.createSession || cardPreview) {
        return {
          ok: false,
          error: { code: "create_disabled", message: "Create session is not available" },
        };
      }
      if (tier !== "standard" && tier !== "high") {
        return {
          ok: false,
          error: { code: "invalid_tier", message: "tier must be standard or high" },
        };
      }
      const token = gate.current();
      await apiJson(paths.create, {
        method: "POST",
        body: { key: cardKey, tier, requestId },
        writeIntent,
      });
      if (!gate.isCurrent(token)) return { ok: true };
      await loadTargetAndHistory(gate.bump());
      return { ok: true };
    },
    async resumeSession({ requestId = globalThis.crypto.randomUUID() } = {}) {
      if (!model.capabilities?.resumeSession || cardPreview) {
        return {
          ok: false,
          error: { code: "resume_disabled", message: "Resume session is not available" },
        };
      }
      const token = gate.current();
      const sdk = isSdkSession(model.session);
      await apiJson(sdk ? paths.resume : (paths.legacyResume ?? paths.resume), {
        method: "POST",
        body: { key: cardKey, session: model.session?.id ?? null,
          ...(sdk ? { generation: model.session.generation, requestId } : {}) },
        writeIntent,
      });
      if (!gate.isCurrent(token)) return { ok: true };
      await loadTargetAndHistory(gate.bump());
      return { ok: true };
    },
    disconnect() {
      closeSocket();
    },
  };
}
