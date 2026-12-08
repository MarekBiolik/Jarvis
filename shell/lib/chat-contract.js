/** Decision kinds the shared chat view understands. */
export const DECISION_KINDS = [
  "workflow_approval",
  "tool_consent",
  "agent_question",
  "form",
  "plan",
];

export function emptyChatModel() {
  return {
    status: "no_session",
    target: null,
    session: null,
    hostSessions: [],
    messages: [],
    olderCursor: null,
    decisions: [],
    streaming: null,
    planText: null,
    tier: null,
    recovery: null,
    submittingRequestId: null,
    capabilities: {
      createSession: false,
      resumeSession: false,
      simulation: false,
    },
    simulation: null,
    error: null,
    draftKey: null,
  };
}

/**
 * Generation token: bump on card/session change; ignore stale callbacks.
 */
export function createGenerationGate() {
  let gen = 0;
  return {
    bump() {
      gen += 1;
      return gen;
    },
    current() {
      return gen;
    },
    isCurrent(token) {
      return token === gen;
    },
  };
}

export function normalizeMessage(raw, index = 0) {
  if (!raw || typeof raw !== "object") return null;
  const role =
    raw.role === "you" || raw.role === "user"
      ? "user"
      : raw.role === "agent" || raw.role === "assistant"
        ? "agent"
        : raw.role === "system"
          ? "system"
          : raw.role === "tool"
            ? "tool"
            : "agent";
  return {
    id: String(raw.id ?? `msg-${index}`),
    role,
    text: String(raw.text ?? raw.body ?? ""),
    at: raw.at ?? null,
    tool: raw.tool ?? null,
    streaming: Boolean(raw.streaming),
    agentId: raw.agentId ?? null,
  };
}

export function normalizeDecision(raw) {
  if (!raw || typeof raw !== "object") return null;
  const requestId = String(raw.requestId ?? raw.id ?? "").trim();
  if (!requestId) return null;
  const kind = String(raw.kind ?? "workflow_approval");
  return {
    requestId,
    sessionId: raw.sessionId != null ? String(raw.sessionId) : null,
    kind,
    title: raw.title != null ? String(raw.title) : kind,
    body: raw.body != null ? String(raw.body) : raw.draft != null ? String(raw.draft) : "",
    options: Array.isArray(raw.options) ? raw.options : null,
    fields: Array.isArray(raw.fields) ? raw.fields : null,
    planActions: Array.isArray(raw.planActions) ? raw.planActions : null,
    allowText: Boolean(raw.allowText),
    allowFeedback: Boolean(raw.allowFeedback),
    meta: raw.meta ?? null,
    workflowKind: raw.workflowKind ?? raw.approvalKind ?? null,
    taskKey: raw.taskKey ?? null,
  };
}
