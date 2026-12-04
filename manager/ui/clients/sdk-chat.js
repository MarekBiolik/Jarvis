import {
  createGenerationGate,
  emptyChatModel,
} from "../lib/chat-contract.js";
import { apiJson, wsUrl } from "../lib/http.js";
import {
  applyLiveEvent,
  decisionsFromSnapshot,
  eventsToMessages,
  isSdkSession,
  mergeMessagesById,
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
    resume: "/api/agent/resume",
    ws: "/api/chat/session-ws",
  },
  writeIntent = { name: "X-Jarvis-Board", value: "1" },
  WebSocketImpl = globalThis.WebSocket,
} = {}) {
  const gate = createGenerationGate();
  const listeners = new Set();
  let cardKey = null;
  let model = emptyChatModel();
  let socket = null;
  let socketKey = null;
  let sawReady = false;
  let knownEventIds = new Set();
  let viewingArchiveId = null;
  let targetMeta = null;

  function emit() {
    for (const fn of listeners) fn(model);
  }

  function setModel(patch) {
    model = { ...model, ...patch };
    emit();
  }

  function rememberIds(messages) {
    for (const m of messages ?? []) {
      if (m?.id) knownEventIds.add(String(m.id));
    }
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
    sawReady = false;
  }

  function canWrite() {
    return Boolean(
      model.session?.id &&
        !model.session.readOnly &&
        !viewingArchiveId &&
        model.status === "ready" &&
        sawReady &&
        socket,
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
    const decisions = decisionsFromSnapshot(snap, sessionId);
    const next = { decisions };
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
      sawReady = true;
      const patch = {
        status: model.session?.readOnly ? "readonly" : "ready",
        error: null,
      };
      // historyCursor from ready only when HTTP did not already set a cursor.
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
      // Flat snapshot frame: fields live on the frame itself.
      const { type: _t, ...fields } = data;
      applySnapshot(fields, token);
      return;
    }
    if (data.type === "event") {
      const event = data.event;
      if (!event || typeof event !== "object") return;
      const eid = event.id != null ? String(event.id) : null;
      // Known ids from HTTP history must not double-paint (except stream finish).
      if (
        eid &&
        knownEventIds.has(eid) &&
        event.type !== "assistant.message_delta" &&
        !(event.type === "assistant.message" && model.streaming?.id === eid)
      ) {
        return;
      }
      const applied = applyLiveEvent(event, {
        messages: model.messages,
        streaming: model.streaming,
      });
      if (applied.error) {
        setModel({
          status: "error",
          error: applied.error,
          messages: applied.messages,
          streaming: applied.streaming,
        });
        return;
      }
      if (eid && event.type !== "assistant.message_delta") {
        knownEventIds.add(eid);
      }
      setModel({
        messages: applied.messages,
        streaming: applied.streaming,
      });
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
    if (!isSdkSession(session)) {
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
    if (session.generation != null) qs.set("generation", String(session.generation));
    setModel({ status: "connecting", error: null });
    try {
      socket = new WebSocketImpl(`${wsUrl(paths.ws)}?${qs}`);
      socketKey = `${cardKey}:${session.id}:${session.generation ?? ""}`;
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

  function workflowCaps(target) {
    const wf = target.workflow ?? {};
    return {
      createSession: wf.create === true,
      resumeSession: wf.resume === true,
      simulation: false,
    };
  }

  async function loadArchive(sessionId, token) {
    viewingArchiveId = sessionId;
    closeSocket();
    knownEventIds = new Set();
    const histQs = new URLSearchParams({
      key: cardKey,
      session: sessionId,
    });
    const history = await apiJson(`${paths.history}?${histQs}`);
    if (!gate.isCurrent(token)) return;
    const mapped = eventsToMessages(history.events ?? []);
    rememberIds(mapped);
    setModel({
      status: "readonly",
      session: {
        ...(model.session ?? {}),
        id: sessionId,
        readOnly: true,
        agentId: sessionId,
        generation: null,
        status: "archived",
      },
      messages: mapped,
      olderCursor: null,
      decisions: [],
      streaming: null,
      error: null,
    });
  }

  async function loadTargetAndHistory(token) {
    if (!cardKey) {
      model = emptyChatModel();
      emit();
      return;
    }
    viewingArchiveId = null;
    knownEventIds = new Set();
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
        },
        session,
        hostSessions,
        capabilities: workflowCaps(target),
        error: null,
      };

      if (!session) {
        setModel({ ...emptyChatModel(), ...base, status: "no_session" });
        return;
      }

      if (session.chat_available === false) {
        // History may still be readable; no socket.
        const histQs = new URLSearchParams({
          key: cardKey,
          session: session.id,
        });
        if (session.generation != null) {
          histQs.set("generation", String(session.generation));
        }
        let messages = [];
        try {
          const history = await apiJson(`${paths.history}?${histQs}`);
          if (!gate.isCurrent(token)) return;
          messages = eventsToMessages(history.events ?? []);
          rememberIds(messages);
        } catch {
          /* empty transcript */
        }
        setModel({
          ...base,
          status: session.readOnly ? "readonly" : "unavailable",
          messages,
          olderCursor: null,
          decisions: [],
          error: session.readOnly
            ? null
            : {
                code: "chat_unavailable",
                message: "Chat is not available for this session",
              },
        });
        return;
      }

      if (!isSdkSession(session)) {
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

      const histQs = new URLSearchParams({
        key: cardKey,
        session: session.id,
      });
      if (session.generation != null) {
        histQs.set("generation", String(session.generation));
      }
      const history = await apiJson(`${paths.history}?${histQs}`);
      if (!gate.isCurrent(token)) return;
      const mapped = eventsToMessages(history.events ?? []);
      rememberIds(mapped);
      const olderCursor = history.hasMore
        ? history.cursor ?? "more"
        : history.cursor ?? null;

      setModel({
        ...base,
        status: "connecting",
        messages: mapped,
        olderCursor,
        decisions: [],
        streaming: null,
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
      const activeId = targetMeta?.session?.id ?? model.session?.id;
      if (sessionId === activeId) {
        viewingArchiveId = null;
        await loadTargetAndHistory(token);
        return model;
      }
      await loadArchive(String(sessionId), token);
      return model;
    },
    /** Soft refresh: board polling must not call this for SDK. */
    async refresh() {
      return model;
    },
    async reconnect() {
      // Re-fetch target for a fresh generation before opening the socket.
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
      if (viewingArchiveId) return model;
      const token = gate.current();
      const qs = new URLSearchParams({
        key: cardKey,
        session: model.session.id,
        cursor: model.olderCursor,
      });
      if (model.session.generation != null) {
        qs.set("generation", String(model.session.generation));
      }
      const history = await apiJson(`${paths.history}?${qs}`);
      if (!gate.isCurrent(token)) return model;
      const older = eventsToMessages(history.events ?? []);
      rememberIds(older);
      setModel({
        messages: mergeMessagesById(older, model.messages),
        olderCursor: history.hasMore ? history.cursor ?? null : null,
      });
      return model;
    },
    async sendMessage(text) {
      sendFrame({ type: "message", text: String(text || "") });
      return model;
    },
    async respondDecision(payload) {
      const { requestId } = payload;
      const decision = model.decisions.find((d) => d.requestId === requestId);
      if (!decision) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: "unknown_request", message: "Decision is no longer active" },
        };
      }
      const sessionId = decision.sessionId || model.session?.id;
      if (!sessionId || sessionId !== model.session?.id || viewingArchiveId) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: "session_mismatch", message: "Session changed" },
        };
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
    async createSession({ tier = "standard", requestId = `req-${Date.now()}` } = {}) {
      if (!model.capabilities?.createSession) {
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
    async resumeSession() {
      if (!model.capabilities?.resumeSession) {
        return {
          ok: false,
          error: { code: "resume_disabled", message: "Resume session is not available" },
        };
      }
      const token = gate.current();
      await apiJson(paths.resume, {
        method: "POST",
        body: { key: cardKey, session: model.session?.id ?? null },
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
