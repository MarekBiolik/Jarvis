import { normalizeMessage, normalizeDecision } from "./chat-contract.js";

/**
 * Map SDK history/live events onto the shared chat transcript model.
 * Event shape: { id, type, data, agentId? }
 * event.id identifies the event — not a transcript bubble or stream.
 */

export function agentKey(agentId) {
  return agentId == null || agentId === "" ? "" : String(agentId);
}

export function toolKey(agentId, toolCallId) {
  return `${agentKey(agentId)}::${toolCallId}`;
}

/** Merge raw events by event.id; later copy wins; order follows first-seen then appends. */
export function mergeEventsById(existing, incoming) {
  const map = new Map();
  const order = [];
  for (const list of [existing ?? [], incoming ?? []]) {
    for (const event of list) {
      if (!event || typeof event !== "object") continue;
      const id = event.id != null ? String(event.id) : null;
      if (!id) continue;
      if (!map.has(id)) order.push(id);
      map.set(id, event);
    }
  }
  return order.map((id) => map.get(id));
}

/** @deprecated transcript bubble merge — prefer mergeEventsById for SDK events */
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
    const choices = Array.isArray(schema.oneOf)
      ? schema.oneOf.map((item) => ({ id: item.const, label: item.title ?? item.const }))
      : Array.isArray(schema.enum)
        ? schema.enum.map((value, index) => ({ id: value, label: schema.enumNames?.[index] ?? value }))
        : Array.isArray(schema.items?.anyOf)
          ? schema.items.anyOf.map((item) => ({ id: item.const, label: item.title ?? item.const }))
          : Array.isArray(schema.items?.enum)
            ? schema.items.enum.map((value) => ({ id: value, label: value }))
            : [];
    const type = schema.type === "boolean"
      ? "boolean"
      : schema.type === "number" || schema.type === "integer"
        ? schema.type
        : schema.type === "string" && choices.length
          ? "choice"
          : schema.type === "array"
            ? "multi"
            : schema.type === "string" ? "text" : "unsupported";
    return {
      id,
      label: schema.title ?? schema.description ?? id,
      type,
      value: schema.default ?? (type === "multi" ? [] : ""),
      options: choices,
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
 * Deltas and finals with distinct event.id compose per agentKey.
 * Tools update in place by (agentId, toolCallId).
 */
export function eventsToMessages(events) {
  const messages = [];
  /** @type {Map<string, { text: string, eventIds: string[] }>} */
  const streams = new Map();
  /** @type {Map<string, object>} */
  const tools = new Map();
  function pushOrReplace(msg) {
    if (!msg?.id) return;
    const idx = messages.findIndex((m) => m.id === msg.id);
    if (idx >= 0) messages[idx] = msg;
    else messages.push(msg);
  }

  for (const [index, event] of (events ?? []).entries()) {
    if (!event || typeof event !== "object") continue;
    const type = event.type;
    const data = event.data ?? {};
    const eid = event.id != null ? String(event.id) : `evt-${index}`;
    const aKey = agentKey(event.agentId);

    if (type === "user.message") {
      const msg = normalizeMessage(
        { id: `user:${eid}`, role: "user", text: data.content ?? "", agentId: event.agentId },
        index,
      );
      if (msg?.text.trim()) messages.push(msg);
      continue;
    }
    if (type === "assistant.message_delta") {
      const prev = streams.get(aKey) ?? { text: "", eventIds: [] };
      prev.text += String(data.deltaContent ?? "");
      prev.eventIds.push(eid);
      streams.set(aKey, prev);
      continue;
    }
    if (type === "assistant.message") {
      const partial = streams.get(aKey);
      streams.delete(aKey);
      const content = data.content != null ? String(data.content) : "";
      const text = content.trim() ? content : partial?.text ?? content;
      // Each final is its own turn. Deltas before it are consumed above.
      const msg = normalizeMessage(
        { id: `agent:${aKey || "main"}:${eid}`, role: "agent", text, agentId: event.agentId },
        index,
      );
      if (msg?.text.trim()) pushOrReplace(msg);
      continue;
    }
    if (type === "tool.execution_start") {
      const toolCallId = String(data.toolCallId ?? eid);
      const tk = toolKey(event.agentId, toolCallId);
      const toolMsg = {
        id: `tool:${tk}`,
        role: "tool",
        text: "",
        tool: {
          name: data.toolName ?? "tool",
          status: "running",
          toolCallId,
          question: data.toolName === "ask_user" && typeof data.question === "string"
            ? data.question : null,
        },
        agentId: event.agentId ?? null,
      };
      tools.set(tk, toolMsg);
      pushOrReplace(toolMsg);
      continue;
    }
    if (type === "tool.execution_complete") {
      const toolCallId = String(data.toolCallId ?? eid);
      const tk = toolKey(event.agentId, toolCallId);
      const prev = tools.get(tk) ?? {
        id: `tool:${tk}`,
        role: "tool",
        text: "",
        tool: { name: "tool", status: "running", toolCallId },
        agentId: event.agentId ?? null,
      };
      const toolMsg = {
        ...prev,
        tool: {
          ...prev.tool,
          name: prev.tool?.name ?? data.toolName ?? "tool",
          status: data.error ? "error" : "ok",
          toolCallId,
          error: Boolean(data.error),
        },
        text: data.error
          ? String(data.errorMessage ?? data.message ?? "Tool failed")
          : String(data.result ?? data.message ?? prev.text ?? ""),
        agentId: event.agentId ?? prev.agentId ?? null,
      };
      tools.set(tk, toolMsg);
      pushOrReplace(toolMsg);
      if (!data.error && typeof data.answer === "string" && data.answer.trim()) {
        pushOrReplace(normalizeMessage(
          { id: `user-answer:${eid}`, role: "user", text: data.answer, agentId: event.agentId },
          index,
        ));
      }
      continue;
    }
    if (type === "session.error") {
      const msg = normalizeMessage(
        { id: `sys:${eid}`, role: "system", text: data.message ?? "Session error" },
        index,
      );
      if (msg) messages.push(msg);
    }
  }

  for (const [aKey, partial] of streams) {
    if (!partial.text.trim()) continue;
    const slotId = `stream:${aKey || "main"}`;
    pushOrReplace(
      normalizeMessage({
        id: slotId,
        role: "agent",
        text: partial.text,
        streaming: true,
        agentId: aKey || null,
      }),
    );
  }
  return messages.filter(Boolean);
}

/**
 * Apply one live event. Prefer rebuilding from a full event list via eventsToMessages.
 * Kept for incremental streaming UI: returns streaming bubble keyed by agent.
 */
export function applyLiveEvent(event, { messages = [], streamingByAgent = null } = {}) {
  const byAgent = streamingByAgent instanceof Map
    ? new Map(streamingByAgent)
    : new Map();
  if (!event || typeof event !== "object") {
    return { messages, streamingByAgent: byAgent };
  }
  const type = event.type;
  const data = event.data ?? {};
  const aKey = agentKey(event.agentId);

  if (type === "assistant.message_delta") {
    const prev = byAgent.get(aKey) ?? "";
    byAgent.set(aKey, prev + String(data.deltaContent ?? ""));
    return {
      messages,
      streamingByAgent: byAgent,
      streaming: {
        id: `stream:${aKey || "main"}`,
        text: byAgent.get(aKey),
        agentId: event.agentId ?? null,
      },
    };
  }
  if (type === "assistant.message") {
    byAgent.delete(aKey);
    const rebuilt = eventsToMessages([
      // synthesize prior non-stream messages is hard; caller should rebuild from raw events
    ]);
    void rebuilt;
    return {
      messages,
      streamingByAgent: byAgent,
      streaming: null,
      finalizeAgent: aKey,
      content: data.content != null ? String(data.content) : null,
      agentId: event.agentId ?? null,
      eventId: event.id != null ? String(event.id) : null,
    };
  }
  if (type === "session.error") {
    return {
      messages,
      streamingByAgent: byAgent,
      streaming: null,
      error: { code: "session_error", message: data.message ?? "Session error" },
    };
  }
  return { messages, streamingByAgent: byAgent };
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

/** Primary streaming bubble for the view (main agent, else first). */
export function primaryStreaming(streamingByAgent) {
  if (!(streamingByAgent instanceof Map) || streamingByAgent.size === 0) return null;
  if (streamingByAgent.has("")) {
    return { id: "stream:main", text: streamingByAgent.get(""), agentId: null };
  }
  const [aKey, text] = streamingByAgent.entries().next().value;
  return { id: `stream:${aKey}`, text, agentId: aKey };
}
