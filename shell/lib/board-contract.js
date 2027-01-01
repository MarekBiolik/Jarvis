/** Canonical Mine column ids for the LED board view. */
export const BOARD_COLUMN_IDS = [
  "open",
  "implement",
  "verification",
  "pr-maintain",
  "merged",
];

export const WATCH_PHASE_IDS = ["analysis", "review"];

/** One hue per board status. Queue labels use the same map. */
export const PHASE_TINT = {
  open: "#59CEF8",
  implement: "#3b82f6",
  verification: "#14b8a6",
  "pr-maintain": "#f59e0b",
  merged: "#34d048",
  analysis: "#a855f7",
  review: "#f472b6",
};

export const PHASE_LABEL = {
  open: "OPEN",
  implement: "IMPLEMENT",
  verification: "VERIFY",
  "pr-maintain": "MAINTAIN",
  merged: "MERGED",
  analysis: "ANALYSIS",
  review: "REVIEW",
};

/** Within a column / queue: attention first, quiet last. `off` aliases `offline`. */
export const AGENT_STATE_ORDER = [
  "error",
  "waiting",
  "working",
  "idle",
  "hold",
  "offline",
];

/** Match LED / robot state hues (shell/robot.js). */
export const AGENT_STATE_TINT = {
  error: "#ff3b3b",
  waiting: "#ffd400",
  working: "#ff7a18",
  idle: "#34d048",
  hold: "#3b9cff",
  offline: "#6b7280",
};

export function normalizeAgentState(state) {
  const raw = String(state ?? "idle").toLowerCase();
  if (raw === "off") return "offline";
  return raw || "idle";
}

export function agentStateRank(state) {
  const i = AGENT_STATE_ORDER.indexOf(normalizeAgentState(state));
  return i < 0 ? AGENT_STATE_ORDER.length : i;
}

function sinceMs(item) {
  const raw = item?.activity?.since ?? item?.updatedAt ?? item?.since;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  return Date.parse(raw ?? 0) || 0;
}

/** Sort cards/agents by activity state, then stable tie-breakers. */
export function compareByAgentState(a, b) {
  const ra = agentStateRank(a?.activity?.state ?? a?.state);
  const rb = agentStateRank(b?.activity?.state ?? b?.state);
  if (ra !== rb) return ra - rb;
  const ta = sinceMs(a);
  const tb = sinceMs(b);
  if (ta !== tb) return ta - tb;
  return String(a?.key ?? a?.id ?? "").localeCompare(String(b?.key ?? b?.id ?? ""));
}

const PHASE_ALIASES = {
  open: "open",
  implement: "implement",
  verify: "verification",
  verification: "verification",
  maintain: "pr-maintain",
  "pr-maintain": "pr-maintain",
  merged: "merged",
  analysis: "analysis",
  review: "review",
};

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Map ledger / alternate phase ids to board column ids.
 * Views never see aliases — only adapters call this.
 */
export function mapPhaseAlias(phase) {
  const key = String(phase ?? "");
  return PHASE_ALIASES[key] ?? key;
}

export function isWatchPhase(phase) {
  return WATCH_PHASE_IDS.includes(mapPhaseAlias(phase));
}

/** Generate a requestId for actions that declare requiresRequestId. */
export function makeRequestId() {
  const alphabet =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
  let id = "r";
  for (let i = 0; i < 20; i += 1) {
    id += alphabet[(Math.random() * alphabet.length) | 0];
  }
  return id;
}

export function isValidRequestId(value) {
  return typeof value === "string" && REQUEST_ID_RE.test(value);
}

/**
 * Accept only a same-origin local path for conversation handoff.
 * Never returns an absolute external URL.
 */
export function sameOriginChatPath(raw, origin = globalThis.location?.origin) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return null;
  try {
    const base = origin || "http://127.0.0.1";
    const parsed = new URL(trimmed, base);
    if (parsed.origin !== new URL(base).origin) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function asPrGate(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = raw.kind === "merge" ? "merge" : raw.kind === "ready" ? "ready"
    : raw.kind === "checks" ? "checks" : null;
  if (!kind) return null;
  let status =
    raw.status === "pass" || raw.status === "fail" || raw.status === "unknown"
      ? raw.status
      : "unknown";
  const stale = raw.stale === true;
  // Stale or missing verdict must never look current and passing.
  if (stale && status === "pass") status = "unknown";
  const reasons = Array.isArray(raw.reasons)
    ? raw.reasons.map((r) => String(r)).filter(Boolean)
    : [];
  return {
    kind,
    status,
    reasons,
    checkedAt: raw.checkedAt != null ? String(raw.checkedAt) : null,
    stale,
  };
}

/** Normalize a host-declared board/card/notice action. */
export function asAction(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  if (!id) return null;
  const kind =
    raw.kind === "toggle" ||
    (!raw.kind &&
      (id === "pause" ||
        typeof raw.state === "boolean" ||
        raw.holdNext === true ||
        raw.holdNext === false))
      ? "toggle"
      : "button";
  let state = true;
  if (typeof raw.state === "boolean") state = raw.state;
  else if (raw.holdNext === true) state = false;
  else if (raw.holdNext === false) state = true;
  const action = {
    id,
    label: raw.label != null ? String(raw.label) : id,
    enabled: raw.enabled !== false,
    reason: raw.reason != null ? String(raw.reason) : null,
    kind,
  };
  if (kind === "toggle") action.state = state;
  if (raw.confirm != null && String(raw.confirm).trim()) {
    action.confirm = String(raw.confirm);
  }
  if (raw.flow === "preview") action.flow = "preview";
  // Legacy pause display used holdNext; keep for older fixtures.
  if (raw.holdNext === true) action.holdNext = true;
  if (raw.requiresRequestId === true) action.requiresRequestId = true;
  const fields = Array.isArray(raw.fields)
    ? raw.fields.map(asField).filter(Boolean)
    : [];
  if (fields.length) action.fields = fields;
  return action;
}

function asField(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name ?? "").trim();
  if (!name) return null;
  const type =
    raw.type === "select" ? "select" : raw.type === "textarea" ? "textarea" : "text";
  const field = {
    name,
    label: raw.label != null ? String(raw.label) : name,
    type,
    required: raw.required === true,
  };
  if (raw.value != null) field.value = String(raw.value);
  if (raw.when && typeof raw.when === "object" && !Array.isArray(raw.when)) {
    const when = {};
    for (const [key, value] of Object.entries(raw.when)) {
      if (value == null) continue;
      when[String(key)] = String(value);
    }
    if (Object.keys(when).length) field.when = when;
  }
  if (type === "select" && Array.isArray(raw.options)) {
    field.options = raw.options
      .map((o) =>
        typeof o === "string"
          ? { id: o, label: o }
          : {
              id: String(o?.id ?? o?.value ?? ""),
              label: String(o?.label ?? o?.id ?? ""),
            },
      )
      .filter((o) => o.id);
  }
  return field;
}

/** Whether a field should show/validate given current sibling values. */
export function fieldIsActive(field, values = {}) {
  if (!field?.when) return true;
  for (const [key, expected] of Object.entries(field.when)) {
    if (String(values[key] ?? "") !== String(expected)) return false;
  }
  return true;
}

function fieldValuesFromAction(action) {
  const values = {};
  for (const field of action?.fields || []) {
    if (field.value != null && String(field.value).trim() !== "") {
      values[field.name] = String(field.value).trim();
    }
  }
  return values;
}

/** True when every active required field already has a value (paste/drop can skip the dialog). */
export function canAutoSubmitBoardAction(action) {
  const values = fieldValuesFromAction(action);
  if (!action?.fields?.length || !Object.keys(values).length) return false;
  for (const field of action.fields) {
    if (!fieldIsActive(field, values)) continue;
    if (field.required && !values[field.name]) return false;
  }
  return true;
}

export function boardActionSubmitBody(action) {
  const values = fieldValuesFromAction(action);
  const body = {};
  for (const field of action?.fields || []) {
    if (!fieldIsActive(field, values)) continue;
    if (values[field.name] != null) body[field.name] = values[field.name];
  }
  return body;
}

function asBoardAction(raw) {
  const base = asAction(raw);
  if (!base) return null;
  const fields = Array.isArray(raw.fields)
    ? raw.fields.map(asField).filter(Boolean)
    : base.fields || [];
  const action = { ...base, fields };
  if (raw.column != null && String(raw.column).trim()) {
    action.column = String(raw.column).trim();
  }
  return action;
}

function asNotice(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  if (!id) return null;
  const level =
    raw.level === "warning" || raw.level === "error" ? raw.level : "info";
  return {
    id,
    level,
    message: raw.message != null ? String(raw.message) : "",
    actions: Array.isArray(raw.actions)
      ? raw.actions.map(asAction).filter(Boolean)
      : [],
  };
}

const RECONCILIATION_STATES = new Set(["running", "decision", "data", "error"]);

function asReconciliationItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const task = String(raw.task ?? "").trim();
  const key = String(raw.key ?? "").trim();
  if (!task || !key) return null;
  const state = RECONCILIATION_STATES.has(raw.state) ? raw.state : null;
  return {
    task,
    key,
    state,
    outcome: raw.outcome === "in-sync" || raw.outcome === "applied" ? raw.outcome : null,
    reason: raw.reason != null ? String(raw.reason) : "",
    chatUrl: sameOriginChatPath(raw.chatUrl),
    finishedAt: Number.isFinite(raw.finishedAt) ? raw.finishedAt : null,
    question: raw.question === true,
  };
}

/** Task-level reconciliation conversations; `items` need attention, `recent` are finished. */
export function asReconciliation(raw) {
  if (!raw || typeof raw !== "object") return { items: [], recent: [], tasks: [], error: null };
  const list = (value) =>
    Array.isArray(value) ? value.map(asReconciliationItem).filter(Boolean) : [];
  return {
    items: list(raw.items).filter((item) => item.state),
    recent: list(raw.recent).filter((item) => !item.state),
    tasks: Array.isArray(raw.tasks) ? raw.tasks.map(String).filter(Boolean) : [],
    error: typeof raw.error === "string" && raw.error.trim() ? raw.error.trim() : null,
  };
}

function asCard(raw) {
  if (!raw || typeof raw !== "object") return null;
  const key = String(raw.key ?? "").trim();
  if (!key) return null;
  const task = String(raw.task ?? "").trim();
  if (!task) return null;
  const phase = mapPhaseAlias(raw.phase);
  const actions = Array.isArray(raw.actions)
    ? raw.actions.map(asAction).filter(Boolean)
    : undefined;
  const prGate = asPrGate(raw.prGate);
  const chatUrl =
    typeof raw.chatUrl === "string" && raw.chatUrl.trim()
      ? String(raw.chatUrl).trim()
      : null;
  const sessionHealth =
    raw.sessionHealth === "offline" || raw.sessionHealth === "unknown"
      ? raw.sessionHealth
      : null;
  return {
    key,
    task,
    title: raw.title != null ? String(raw.title) : task,
    subtask: raw.subtask != null ? String(raw.subtask) : "default",
    phase,
    project: raw.project != null ? String(raw.project) : "—",
    repository:
      raw.repository != null
        ? String(raw.repository)
        : raw.project != null
          ? String(raw.project)
          : "—",
    jira_url: typeof raw.jira_url === "string" ? raw.jira_url : null,
    pr: typeof raw.pr === "string" ? raw.pr : null,
    prState: raw.prState != null ? String(raw.prState) : null,
    prGate,
    chatUrl,
    sessionHealth,
    recoveryAttention: Array.isArray(raw.recoveryAttention)
      ? raw.recoveryAttention.filter((item) => typeof item?.id === "string" && typeof item?.reason === "string")
        .map(({ id, reason }) => ({ id, reason }))
      : [],
    activity: {
      state: raw.activity?.state || "idle",
      since: raw.activity?.since ?? raw.updatedAt ?? null,
      reason: raw.activity?.reason ?? null,
    },
    hold: raw.hold ?? null,
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    kind: raw.kind ?? null,
    auto_dispatch: raw.auto_dispatch ?? null,
    assigned:
      raw.assigned === true ? true : raw.assigned === false ? false : null,
    retained: raw.retained === true,
    task_subtask_count: Number(raw.task_subtask_count) || 1,
    updatedAt: raw.updatedAt ?? null,
    demo: Boolean(raw.demo),
    ...(actions ? { actions } : { actions: [] }),
  };
}

/**
 * Validate and normalize a board document.
 * Fetch failures must pass through `fetchError` — never as empty cards.
 * Missing `actions` becomes an empty list (no invented pause from auto_dispatch).
 */
export function normalizeBoardPayload(raw, { fetchError } = {}) {
  if (fetchError) {
    return {
      ok: false,
      error: {
        code: String(fetchError.code ?? "board_unavailable"),
        message: String(fetchError.message ?? "Board unavailable"),
      },
      payload: null,
    };
  }
  if (!raw || typeof raw !== "object") {
    return {
      ok: false,
      error: { code: "invalid_board", message: "Board payload missing" },
      payload: null,
    };
  }
  const cards = Array.isArray(raw.cards)
    ? raw.cards.map(asCard).filter(Boolean)
    : [];
  const columns = Array.isArray(raw.columns)
    ? raw.columns.map((c) => ({
        id: mapPhaseAlias(c?.id),
        label: c?.label != null ? String(c.label) : mapPhaseAlias(c?.id),
      }))
    : BOARD_COLUMN_IDS.map((id) => ({ id, label: id }));
  return {
    ok: true,
    payload: {
      columns,
      cards,
      generatedAt: raw.generatedAt ?? null,
      notices: Array.isArray(raw.notices)
        ? raw.notices.map(asNotice).filter(Boolean)
        : [],
      boardActions: Array.isArray(raw.boardActions)
        ? raw.boardActions.map(asBoardAction).filter(Boolean)
        : [],
      reconciliation: asReconciliation(raw.reconciliation),
    },
  };
}

/**
 * Preview cards surface host-declared actions only when explicitly opted in.
 * Watch cards keep host-authorized actions without becoming Mine.
 * Read-only and stale snapshots never advertise current writes.
 */
export function visibleCardActions(
  card,
  { readOnly = false, stale = false, previewInMine = false } = {},
) {
  if (readOnly || stale) return [];
  if (!card) return [];
  if (!previewInMine && !isWatchPhase(card.phase)) {
    if (card.assigned === null || card.retained === true) return [];
  }
  return Array.isArray(card.actions) ? card.actions : [];
}

export { asField, asPrGate };
