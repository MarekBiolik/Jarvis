import {
  createGenerationGate,
  emptyChatModel,
  normalizeDecision,
  normalizeMessage,
} from "../lib/chat-contract.js";
import { apiJson, wsUrl } from "../lib/http.js";

/**
 * Canonical HTTP + WebSocket chat client. Paths are relative to the shell origin.
 */
export function createHttpChatClient({
  paths = {
    target: "/api/chat/target",
    history: "/api/chat/history",
    message: "/api/chat/message",
    decide: "/api/chat/decide",
    create: "/api/chat/sessions",
    resume: "/api/chat/sessions/resume",
    ws: "/api/chat/ws",
  },
  WebSocketImpl = globalThis.WebSocket,
} = {}) {
  const gate = createGenerationGate();
  const listeners = new Set();
  let cardKey = null;
  let model = emptyChatModel();
  let socket = null;
  let socketCard = null;

  function emit() {
    for (const fn of listeners) fn(model);
  }

  function applySnapshot(snap, token) {
    if (!gate.isCurrent(token)) return;
    const next = emptyChatModel();
    next.draftKey = cardKey;
    next.target = snap.target ?? {
      cardKey,
      task: snap.task ?? null,
      title: snap.title ?? null,
      phase: snap.phase ?? null,
      project: snap.project ?? null,
      repository: snap.repository ?? null,
    };
    next.session = snap.session
      ? {
          id: String(snap.session.id),
          status: snap.session.status || "idle",
          readOnly: Boolean(snap.session.readOnly),
          agentId: snap.session.agentId ?? null,
          deferred: snap.session.deferred ?? null,
        }
      : null;
    next.messages = (snap.messages ?? [])
      .map((m, i) => normalizeMessage(m, i))
      .filter(Boolean);
    next.olderCursor = snap.olderCursor ?? null;
    next.decisions = (snap.decisions ?? []).map(normalizeDecision).filter(Boolean);
    next.streaming = snap.streaming ?? null;
    next.capabilities = {
      createSession: Boolean(snap.capabilities?.createSession),
      resumeSession: Boolean(snap.capabilities?.resumeSession),
      simulation: false,
    };
    if (!next.session) next.status = "no_session";
    else if (next.session.readOnly) next.status = "readonly";
    else if (snap.connection === "connecting") next.status = "connecting";
    else if (snap.connection === "disconnected") next.status = "disconnected";
    else if (snap.error) {
      next.status = "error";
      next.error = snap.error;
    } else next.status = "ready";
    if (snap.error && next.status !== "error") {
      next.error = snap.error;
    }
    model = next;
    emit();
  }

  function handleEvent(event, token) {
    if (!gate.isCurrent(token)) return;
    if (event.type === "ready") {
      model = { ...model, status: model.session?.readOnly ? "readonly" : "ready", error: null };
      emit();
      return;
    }
    if (event.type === "snapshot") {
      applySnapshot(event.payload ?? event, token);
      return;
    }
    if (event.type === "transcript.append") {
      const msg = normalizeMessage(event.message ?? event.payload);
      if (!msg) return;
      const messages = [...model.messages.filter((m) => m.id !== msg.id), msg];
      model = { ...model, messages, streaming: null };
      emit();
      return;
    }
    if (event.type === "transcript.stream") {
      const chunk = String(event.text ?? event.payload?.text ?? "");
      const id = String(event.messageId ?? event.payload?.messageId ?? "stream");
      const prev = model.streaming?.id === id ? model.streaming.text : "";
      model = {
        ...model,
        streaming: { id, text: prev + chunk },
      };
      emit();
      return;
    }
    if (event.type === "transcript.stream_end") {
      const id = String(event.messageId ?? model.streaming?.id ?? "stream");
      const text = model.streaming?.text ?? "";
      if (text) {
        const msg = normalizeMessage({ id, role: "agent", text });
        model = {
          ...model,
          messages: [...model.messages.filter((m) => m.id !== id), msg],
          streaming: null,
        };
      } else {
        model = { ...model, streaming: null };
      }
      emit();
      return;
    }
    if (event.type === "decision") {
      const decision = normalizeDecision(event.decision ?? event.payload);
      if (!decision) return;
      const decisions = [
        ...model.decisions.filter((d) => d.requestId !== decision.requestId),
        decision,
      ];
      model = { ...model, decisions };
      emit();
      return;
    }
    if (event.type === "decision.resolved") {
      const requestId = String(event.requestId ?? "");
      model = {
        ...model,
        decisions: model.decisions.filter((d) => d.requestId !== requestId),
      };
      emit();
      return;
    }
    if (event.type === "error") {
      model = {
        ...model,
        status: "error",
        error: {
          code: event.code || "chat_error",
          message: event.message || "Chat error",
        },
      };
      emit();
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
    socketCard = null;
  }

  function connectSocket(token) {
    closeSocket();
    if (!cardKey || !WebSocketImpl) return;
    try {
      const url = `${wsUrl(paths.ws)}?cardKey=${encodeURIComponent(cardKey)}`;
      model = { ...model, status: model.session?.readOnly ? "readonly" : "connecting" };
      emit();
      socket = new WebSocketImpl(url);
      socketCard = cardKey;
      socket.onopen = () => {
        if (!gate.isCurrent(token) || socketCard !== cardKey) return;
        if (model.status === "connecting") {
          model = { ...model, status: model.session?.readOnly ? "readonly" : "ready" };
          emit();
        }
      };
      socket.onmessage = (ev) => {
        if (!gate.isCurrent(token) || socketCard !== cardKey) return;
        let data;
        try {
          data = JSON.parse(String(ev.data || ""));
        } catch {
          return;
        }
        handleEvent(data, token);
      };
      socket.onerror = () => {
        if (!gate.isCurrent(token) || socketCard !== cardKey) return;
        model = {
          ...model,
          status: "disconnected",
          error: { code: "ws_error", message: "Connection error" },
        };
        emit();
      };
      socket.onclose = () => {
        if (!gate.isCurrent(token) || socketCard !== cardKey) return;
        if (model.status !== "error" && model.status !== "ready" && model.status !== "readonly") {
          model = {
            ...model,
            status: "disconnected",
            error: { code: "ws_closed", message: "Disconnected" },
          };
          emit();
        }
      };
    } catch (err) {
      model = {
        ...model,
        status: "disconnected",
        error: { code: "ws_error", message: err.message || String(err) },
      };
      emit();
    }
  }

  async function loadTargetAndHistory(token) {
    if (!cardKey) {
      model = emptyChatModel();
      emit();
      return;
    }
    model = {
      ...emptyChatModel(),
      draftKey: cardKey,
      status: "loading",
      target: { cardKey, task: null, title: null },
    };
    emit();
    try {
      const target = await apiJson(
        `${paths.target}?cardKey=${encodeURIComponent(cardKey)}`,
      );
      if (!gate.isCurrent(token)) return;
      const history = await apiJson(
        `${paths.history}?cardKey=${encodeURIComponent(cardKey)}`,
      );
      if (!gate.isCurrent(token)) return;
      applySnapshot(
        {
          target: target.target ?? target,
          session: target.session ?? history.session ?? null,
          messages: history.messages ?? [],
          olderCursor: history.olderCursor ?? null,
          decisions: target.decisions ?? history.decisions ?? [],
          capabilities: target.capabilities ?? {},
          connection: "connecting",
        },
        token,
      );
      connectSocket(token);
    } catch (err) {
      if (!gate.isCurrent(token)) return;
      model = {
        ...emptyChatModel(),
        draftKey: cardKey,
        status: "error",
        error: {
          code: err.code || "chat_unavailable",
          message: err.message || String(err),
        },
        target: { cardKey, task: null, title: null },
      };
      emit();
    }
  }

  return {
    kind: "http",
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
    async refresh() {
      const token = gate.current();
      await loadTargetAndHistory(token);
      return model;
    },
    async reconnect() {
      const token = gate.current();
      connectSocket(token);
      return model;
    },
    async loadOlder() {
      if (!model.olderCursor || !cardKey) return model;
      const token = gate.current();
      const history = await apiJson(
        `${paths.history}?cardKey=${encodeURIComponent(cardKey)}&cursor=${encodeURIComponent(model.olderCursor)}`,
      );
      if (!gate.isCurrent(token)) return model;
      const older = (history.messages ?? [])
        .map((m, i) => normalizeMessage(m, i))
        .filter(Boolean);
      model = {
        ...model,
        messages: [...older, ...model.messages],
        olderCursor: history.olderCursor ?? null,
      };
      emit();
      return model;
    },
    async sendMessage(text) {
      const token = gate.current();
      await apiJson(paths.message, {
        method: "POST",
        body: { cardKey, text, sessionId: model.session?.id ?? null },
      });
      if (!gate.isCurrent(token)) return model;
      return model;
    },
    async respondDecision(payload) {
      const { requestId } = payload;
      try {
        await apiJson(paths.decide, {
          method: "POST",
          body: {
            cardKey,
            sessionId: model.session?.id ?? null,
            requestId,
            accept: payload.accept,
            text: payload.text ?? null,
            choice: payload.choice ?? null,
            fields: payload.fields ?? null,
          },
        });
        return { ok: true, keptOpen: false };
      } catch (err) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: err.code || "decide_failed", message: err.message || String(err) },
        };
      }
    },
    async createSession() {
      const token = gate.current();
      await apiJson(paths.create, {
        method: "POST",
        body: { cardKey },
      });
      if (!gate.isCurrent(token)) return { ok: true };
      await loadTargetAndHistory(token);
      return { ok: true };
    },
    async resumeSession() {
      const token = gate.current();
      await apiJson(paths.resume, {
        method: "POST",
        body: { cardKey, sessionId: model.session?.id ?? null },
      });
      if (!gate.isCurrent(token)) return { ok: true };
      await loadTargetAndHistory(token);
      return { ok: true };
    },
    disconnect() {
      closeSocket();
    },
  };
}
