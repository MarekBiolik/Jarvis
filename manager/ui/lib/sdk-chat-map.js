import { normalizeMessage, normalizeDecision } from "./chat-contract.js";

/**
 * Map SDK history/live events onto the shared chat transcript model.
 * Event shape: { id, type, data, agentId? }
 */

export function mergeMessagesById(existing, incoming) {
  const map = new Map();
  for (const m of existing ?? []) {
    if (m?.id) map.set(m.id, m);
  }
  for (const m of incoming ?? []) {
    if (!m?.id) continue;
    map.set(m.id, m);
  }
  return [...map.values()];
}

export function isSdkSession(session) {
  return String(session?.backend ?? "").toLowerCase() === "sdk";
}

function schemaFields(requestedSchema) {
  const props = requestedSchema?.properties ?? {};
  const required = new Set(requestedSchema?.required ?? []);
  return Object.entries(props).map(([id, schema]) => {
    const type = schema.type === "boolean"
      ? "boolean"
      : schema.type === "number" || schema.type === "integer"
        ? "number"
        : Array.isArray(schema.enum)
          ? "choice"
          : schema.type === "array"
            ? "multi"
            : "text";
    return {
      id,
      label: schema.title ?? schema.description ?? id,
      type,
      value: schema.default ?? (type === "multi" ? [] : type === "boolean" ? false : ""),
      options: Array.isArray(schema.enum)
        ? schema.enum.map((v) => ({ id: String(v), label: String(v) }))
        : Array.isArray(schema.items?.enum)
          ? schema.items.enum.map((v) => ({ id: String(v), label: String(v) }))
          : null,
      required: required.has(id),
    };
  });
}

function permissionBody(req) {
  const parts = [];
  if (req.kind) parts.push(`**${req.kind}**`);
  if (req.intention) parts.push(req.intention);
  if (req.fileName) parts.push(`File: \`${req.fileName}\``);
  if (req.fullCommandText) parts.push("```\n" + req.fullCommandText + "\n```");
  if (req.url) parts.push(req.url);
  if (req.diff) parts.push("```diff\n" + req.diff + "\n```");
  return parts.join("\n\n");
}

/**
 * Reduce a list of SDK events into transcript messages.
 * Handles deltas and tool start/complete across the same list.
 */
export function eventsToMessages(events) {
  const messages = new Map();
  const streaming = new Map();
  const tools = new Map();

  for (const [index, event] of (events ?? []).entries()) {
    if (!event || typeof event !== "object") continue;
    const type = event.type;
    const data = event.data ?? {};
    const id = event.id != null ? String(event.id) : `evt-${index}`;

    if (type === "user.message") {
      const msg = normalizeMessage(
        { id, role: "user", text: data.content ?? "", agentId: event.agentId },
        index,
      );
      if (msg) messages.set(id, msg);
      continue;
    }
    if (type === "assistant.message_delta") {
      const prev = streaming.get(id) ?? "";
      streaming.set(id, prev + String(data.deltaContent ?? ""));
      continue;
    }
    if (type === "assistant.message") {
      const text = data.content != null
        ? String(data.content)
        : streaming.get(id) ?? "";
      streaming.delete(id);
      const msg = normalizeMessage(
        { id, role: "agent", text, agentId: event.agentId },
        index,
      );
      if (msg) messages.set(id, msg);
      continue;
    }
    if (type === "tool.execution_start") {
      const toolCallId = String(data.toolCallId ?? id);
      tools.set(toolCallId, {
        id: toolCallId,
        role: "tool",
        text: "",
        tool: {
          name: data.toolName ?? "tool",
          status: "running",
          toolCallId,
        },
        agentId: event.agentId ?? null,
      });
      continue;
    }
    if (type === "tool.execution_complete") {
      const toolCallId = String(data.toolCallId ?? id);
      const prev = tools.get(toolCallId) ?? {
        id: toolCallId,
        role: "tool",
        text: "",
        tool: { name: "tool", status: "running", toolCallId },
      };
      prev.tool = {
        ...prev.tool,
        status: data.error ? "error" : "ok",
        error: Boolean(data.error),
      };
      prev.text = data.error
        ? String(data.errorMessage ?? data.message ?? "Tool failed")
        : String(data.result ?? data.message ?? prev.text ?? "");
      if (event.agentId) prev.agentId = event.agentId;
      tools.set(toolCallId, prev);
      continue;
    }
    if (type === "session.error") {
      const msg = normalizeMessage(
        { id, role: "system", text: data.message ?? "Session error" },
        index,
      );
      if (msg) messages.set(id, msg);
    }
  }

  for (const [id, text] of streaming) {
    if (!messages.has(id)) {
      messages.set(id, normalizeMessage({ id, role: "agent", text, streaming: true }));
    }
  }
  for (const [toolCallId, toolMsg] of tools) {
    messages.set(toolCallId, toolMsg);
  }
  return [...messages.values()].filter(Boolean);
}

/**
 * Apply one live event onto messages + streaming state.
 * Returns { messages, streaming, error? }.
 */
export function applyLiveEvent(event, { messages = [], streaming = null } = {}) {
  if (!event || typeof event !== "object") {
    return { messages, streaming };
  }
  const type = event.type;
  const data = event.data ?? {};
  const id = event.id != null ? String(event.id) : null;

  if (type === "assistant.message_delta") {
    const streamId = id ?? streaming?.id ?? "stream";
    const prev = streaming?.id === streamId ? streaming.text : "";
    return {
      messages,
      streaming: { id: streamId, text: prev + String(data.deltaContent ?? "") },
    };
  }
  if (type === "assistant.message") {
    const msgId = id ?? streaming?.id;
    const text = data.content != null
      ? String(data.content)
      : streaming?.id === msgId
        ? streaming.text
        : "";
    const msg = normalizeMessage({
      id: msgId,
      role: "agent",
      text,
      agentId: event.agentId,
    });
    return {
      messages: mergeMessagesById(messages, msg ? [msg] : []),
      streaming: streaming?.id === msgId ? null : streaming,
    };
  }
  if (type === "user.message") {
    const msg = normalizeMessage({
      id,
      role: "user",
      text: data.content ?? "",
      agentId: event.agentId,
    });
    return { messages: mergeMessagesById(messages, msg ? [msg] : []), streaming };
  }
  if (type === "tool.execution_start" || type === "tool.execution_complete") {
    const toolCallId = String(data.toolCallId ?? id);
    const others = messages.filter((m) => !(m.role === "tool" && m.id === toolCallId));
    if (type === "tool.execution_start") {
      return {
        messages: [
          ...others,
          {
            id: toolCallId,
            role: "tool",
            text: "",
            tool: { name: data.toolName ?? "tool", status: "running", toolCallId },
            agentId: event.agentId ?? null,
          },
        ],
        streaming,
      };
    }
    const prev = messages.find((m) => m.role === "tool" && m.id === toolCallId);
    return {
      messages: [
        ...others,
        {
          id: toolCallId,
          role: "tool",
          text: data.error
            ? String(data.errorMessage ?? data.message ?? "Tool failed")
            : String(data.result ?? data.message ?? prev?.text ?? ""),
          tool: {
            name: prev?.tool?.name ?? data.toolName ?? "tool",
            status: data.error ? "error" : "ok",
            toolCallId,
            error: Boolean(data.error),
          },
          agentId: event.agentId ?? prev?.agentId ?? null,
        },
      ],
      streaming,
    };
  }
  if (type === "session.error") {
    return {
      messages,
      streaming,
      error: { code: "session_error", message: data.message ?? "Session error" },
    };
  }
  return { messages, streaming };
}

export function eventToMessage(event, index = 0) {
  const list = eventsToMessages([event]);
  return list[0] ?? null;
}

/**
 * Build decision cards from an SDK session snapshot.
 * Items are { requestId, request }. snapshot.plan is text/null, not a decision.
 */
export function decisionsFromSnapshot(snap, sessionId) {
  const out = [];
  for (const p of snap?.permissions ?? []) {
    const req = p.request ?? {};
    const d = normalizeDecision({
      requestId: p.requestId,
      sessionId,
      kind: "tool_consent",
      title: req.kind ?? "Tool consent",
      body: permissionBody(req),
      meta: p,
    });
    if (d) out.push(d);
  }
  for (const q of snap?.userInput ?? []) {
    const req = q.request ?? {};
    const d = normalizeDecision({
      requestId: q.requestId,
      sessionId,
      kind: "agent_question",
      title: "Agent question",
      body: req.question ?? "",
      options: (req.choices ?? []).map((c) =>
        typeof c === "string" ? { id: c, label: c } : { id: c.id ?? c.value, label: c.label ?? c.id },
      ),
      allowText: req.allowFreeform !== false,
      meta: q,
    });
    if (d) out.push(d);
  }
  for (const e of snap?.elicitation ?? []) {
    const req = e.request ?? {};
    const d = normalizeDecision({
      requestId: e.requestId,
      sessionId,
      kind: "form",
      title: "Form",
      body: req.message ?? "",
      fields: schemaFields(req.requestedSchema),
      meta: e,
    });
    if (d) out.push(d);
  }
  for (const p of snap?.plans ?? []) {
    const req = p.request ?? {};
    const d = normalizeDecision({
      requestId: p.requestId,
      sessionId,
      kind: "plan",
      title: req.summary ?? "Plan",
      body: req.planContent ?? "",
      planActions: req.actions ?? null,
      allowFeedback: true,
      meta: { ...p, recommendedAction: req.recommendedAction ?? null },
    });
    if (d) out.push(d);
  }
  return out;
}

/** @deprecated use isSdkSession */
export function isSdkBackend(sessionOrHost) {
  if (sessionOrHost?.backend != null) return isSdkSession(sessionOrHost);
  return false;
}
