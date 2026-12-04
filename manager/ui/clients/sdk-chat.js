import {
  createGenerationGate,
  emptyChatModel,
} from "../lib/chat-contract.js";
import { apiJson, wsUrl } from "../lib/http.js";
import {
  decisionsFromSnapshot,
  eventToMessage,
  eventsToMessages,
  isSdkBackend,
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
  writeIntent = { name: "x-jarvis-intent", value: "fixture" },
  WebSocketImpl = globalThis.WebSocket,
} = {}) {
  const gate = createGenerationGate();
  const listeners = new Set();
  let cardKey = null;
  let model = emptyChatModel();
  let socket = null;
  let socketKey = null;
  let sawReady = false;
  let targetMeta = null;

  function emit() {
    for (const fn of listeners) fn(model);
  }

  function setModel(patch) {
    model = { ...model, ...patch };
    emit();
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
    // Snapshot without transcript must not wipe loaded history / cursor.
    const next = {
      decisions,
      streaming: snap.busy ? model.streaming : model.streaming,
    };
    if (snap.busy != null) {
      next.session = model.session
        ? { ...model.session, status: snap.busy ? "working" : model.session.status }
        : model.session;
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
      setModel({
        status: model.session?.readOnly ? "readonly" : "ready",
        error: null,
        capabilities: {
          ...model.capabilities,
          ...(data.history
            ? { hasHistoryHint: true }
            : {}),
        },
      });
      return;
    }
    if (data.type === "snapshot") {
      applySnapshot(data.snapshot ?? data.payload ?? data, token);
      return;
    }
    if (data.type === "event") {
      const event = data.event ?? data.payload;
      const et = event?.type || event?.kind;
      if (et === "assistant_delta" || et === "stream_delta") {
        const id = String(event.messageId ?? event.id ?? "stream");
        const chunk = String(event.text ?? event.delta ?? "");
        const prev = model.streaming?.id === id ? model.streaming.text : "";
        setModel({ streaming: { id, text: prev + chunk } });
        return;
      }
      if (et === "assistant_message_end" || et === "stream_end") {
        const id = String(event.messageId ?? model.streaming?.id ?? "stream");
        const text = model.streaming?.text ?? event.text ?? "";
        if (text) {
          const msg = eventToMessage({
            id,
            type: "assistant_message",
            text,
            at: event.at,
          });
          setModel({
            messages: mergeMessagesById(model.messages, msg ? [msg] : []),
            streaming: null,
          });
        } else {
          setModel({ streaming: null });
        }
        return;
      }
      if (et === "decision_resolved" || et === "request_resolved") {
        const requestId = String(event.requestId ?? "");
        setModel({
          decisions: model.decisions.filter((d) => d.requestId !== requestId),
        });
        return;
      }
      const msg = eventToMessage(event);
      if (msg) {
        setModel({ messages: mergeMessagesById(model.messages, [msg]) });
      }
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
    if (!session.chat_available && session.chat_available !== undefined) {
      setModel({
        status: "unavailable",
        error: { code: "chat_unavailable", message: "Chat is not available for this session" },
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

  async function loadTargetAndHistory(token) {
    if (!cardKey) {
      model = emptyChatModel();
      emit();
      return;
    }
    setModel({
      ...emptyChatModel(),
      draftKey: cardKey,
      status: "loading",
      target: { cardKey, task: null, title: null },
      messages: model.draftKey === cardKey ? model.messages : [],
      olderCursor: model.draftKey === cardKey ? model.olderCursor : null,
    });
    try {
      const target = await apiJson(
        `${paths.target}?key=${encodeURIComponent(cardKey)}`,
      );
      if (!gate.isCurrent(token)) return;
      targetMeta = target;
      const card = target.card ?? {};
      const session = target.session
        ? {
            id: String(target.session.id ?? target.session.sessionId),
            status: target.session.state || target.session.status || "idle",
            readOnly: Boolean(target.session.readOnly),
            agentId: target.session.id ?? null,
            backend: target.session_host?.backend ?? target.session.backend ?? null,
            chat_available: target.session.chat_available !== false,
            generation: target.session.generation ?? null,
            deferred: null,
          }
        : null;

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
        capabilities: {
          createSession: Boolean(target.workflow?.canCreate ?? target.capabilities?.createSession),
          resumeSession: Boolean(target.workflow?.canResume ?? target.capabilities?.resumeSession),
          simulation: false,
        },
        error: null,
      };

      if (!session) {
        setModel({ ...emptyChatModel(), ...base, status: "no_session" });
        return;
      }

      if (!isSdkBackend(target.session_host) && target.session_host?.backend) {
        setModel({
          ...emptyChatModel(),
          ...base,
          status: "unavailable",
          error: {
            code: "legacy_unsupported",
            message: "This session host is not supported in SDK mode",
          },
        });
        return;
      }

      if (!isSdkBackend(target.session_host) && !target.session_host) {
        // Missing host metadata — treat as unavailable rather than guessing legacy.
        setModel({
          ...emptyChatModel(),
          ...base,
          status: "unavailable",
          error: {
            code: "host_unknown",
            message: "Session host is unavailable",
          },
        });
        return;
      }

      let messages = model.draftKey === cardKey ? model.messages : [];
      let olderCursor = model.draftKey === cardKey ? model.olderCursor : null;
      const histQs = new URLSearchParams({
        key: cardKey,
        session: session.id,
      });
      if (session.generation != null) histQs.set("generation", String(session.generation));
      const history = await apiJson(`${paths.history}?${histQs}`);
      if (!gate.isCurrent(token)) return;
      const mapped = eventsToMessages(history.events ?? history.messages ?? []);
      messages = mergeMessagesById([], mapped);
      olderCursor = history.hasMore
        ? history.cursor ?? "more"
        : history.cursor ?? null;

      setModel({
        ...base,
        status: "connecting",
        messages,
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
    /** Soft refresh: board polling must not call this for SDK. */
    async refresh() {
      return model;
    },
    async reconnect() {
      const token = gate.current();
      if (!model.session?.id) {
        await loadTargetAndHistory(token);
        return model;
      }
      connectSocket(token);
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
      if (model.session.generation != null) {
        qs.set("generation", String(model.session.generation));
      }
      const history = await apiJson(`${paths.history}?${qs}`);
      if (!gate.isCurrent(token)) return model;
      const older = eventsToMessages(history.events ?? history.messages ?? []);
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
      if (!sessionId || sessionId !== model.session?.id) {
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
          sendFrame({
            type: "elicitation",
            requestId,
            action: payload.accept === false ? "cancel" : "submit",
            content: payload.fields ?? payload.content ?? {},
          });
        } else if (decision.kind === "plan") {
          sendFrame({
            type: "plan",
            requestId,
            approved: payload.accept !== false && payload.approved !== false,
            selectedAction: payload.selectedAction ?? payload.choice ?? null,
            feedback: payload.feedback ?? payload.text ?? null,
          });
        } else {
          return {
            ok: false,
            keptOpen: true,
            requestId,
            error: { code: "unsupported", message: `Unsupported decision ${decision.kind}` },
          };
        }
        // Keep card open until source confirms (snapshot / decision_resolved).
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
    async createSession({ tier = "default", requestId = `req-${Date.now()}` } = {}) {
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
