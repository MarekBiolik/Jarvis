import { normalizeMessage, normalizeDecision } from "./chat-contract.js";

/**
 * Map SDK history/live events onto the shared chat transcript model.
 * Dedupes by message id so history + live do not double-paint.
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

export function eventToMessage(event, index = 0) {
  if (!event || typeof event !== "object") return null;
  const type = event.type || event.kind;
  if (type === "user_message" || type === "user") {
    return normalizeMessage(
      { id: event.id, role: "user", text: event.text ?? event.content, at: event.at },
      index,
    );
  }
  if (type === "assistant_message" || type === "agent" || type === "assistant") {
    return normalizeMessage(
      { id: event.id, role: "agent", text: event.text ?? event.content, at: event.at },
      index,
    );
  }
  if (type === "system") {
    return normalizeMessage(
      { id: event.id, role: "system", text: event.text ?? event.content, at: event.at },
      index,
    );
  }
  if (type === "tool_status" || type === "tool") {
    return normalizeMessage(
      {
        id: event.id,
        role: "tool",
        text: event.text ?? event.detail ?? "",
        tool: { name: event.name ?? event.tool?.name, status: event.status ?? event.tool?.status },
        at: event.at,
      },
      index,
    );
  }
  if (type === "assistant_delta" || type === "stream_delta") {
    return null; // handled as streaming separately
  }
  // Generic fallback when payload already looks like a message
  if (event.role || event.text || event.body) {
    return normalizeMessage(event, index);
  }
  return null;
}

export function eventsToMessages(events) {
  return (events ?? []).map(eventToMessage).filter(Boolean);
}

/**
 * Build decision cards from an SDK session snapshot.
 */
export function decisionsFromSnapshot(snap, sessionId) {
  const out = [];
  for (const p of snap?.permissions ?? []) {
    const d = normalizeDecision({
      requestId: p.requestId ?? p.id,
      sessionId,
      kind: "tool_consent",
      title: p.title ?? p.tool ?? "Tool consent",
      body: p.description ?? p.body ?? "",
      meta: p,
    });
    if (d) out.push(d);
  }
  const inputs = snap?.userInput
    ? Array.isArray(snap.userInput)
      ? snap.userInput
      : [snap.userInput]
    : [];
  for (const q of inputs) {
    const d = normalizeDecision({
      requestId: q.requestId ?? q.id,
      sessionId,
      kind: "agent_question",
      title: q.title ?? "Agent question",
      body: q.prompt ?? q.body ?? "",
      options: q.options ?? null,
      allowText: q.allowFreeform !== false,
      meta: q,
    });
    if (d) out.push(d);
  }
  const elicits = snap?.elicitation
    ? Array.isArray(snap.elicitation)
      ? snap.elicitation
      : [snap.elicitation]
    : [];
  for (const e of elicits) {
    const d = normalizeDecision({
      requestId: e.requestId ?? e.id,
      sessionId,
      kind: "form",
      title: e.title ?? "Form",
      body: e.description ?? e.body ?? "",
      fields: (e.fields ?? []).map((f) => ({
        id: f.id,
        label: f.label ?? f.id,
        type: f.type ?? "text",
        value: f.value ?? "",
        options: f.options ?? null,
      })),
      meta: e,
    });
    if (d) out.push(d);
  }
  const plans = [];
  if (snap?.plan) plans.push(snap.plan);
  for (const p of snap?.plans ?? []) plans.push(p);
  for (const p of plans) {
    const d = normalizeDecision({
      requestId: p.requestId ?? p.id,
      sessionId,
      kind: "plan",
      title: p.title ?? "Plan",
      body: p.body ?? p.markdown ?? p.summary ?? "",
      planActions: p.actions ?? p.selectedActions ?? null,
      allowFeedback: true,
      meta: p,
    });
    if (d) out.push(d);
  }
  return out;
}

export function isSdkBackend(sessionHost) {
  const b = String(sessionHost?.backend ?? sessionHost?.type ?? "").toLowerCase();
  return b === "sdk" || b === "session-sdk" || b === "cursor-sdk";
}
