/** Canonical Mine column ids for the LED board view. */
export const BOARD_COLUMN_IDS = [
  "open",
  "implement",
  "verification",
  "pr-maintain",
  "merged",
];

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

/**
 * Map ledger / alternate phase ids to board column ids.
 * Views never see aliases — only adapters call this.
 */
export function mapPhaseAlias(phase) {
  const key = String(phase ?? "");
  return PHASE_ALIASES[key] ?? key;
}

function asAction(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  if (!id) return null;
  return {
    id,
    label: raw.label != null ? String(raw.label) : id,
    enabled: raw.enabled !== false,
    reason: raw.reason != null ? String(raw.reason) : null,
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
    activity: {
      state: raw.activity?.state || "idle",
      since: raw.activity?.since ?? raw.updatedAt ?? null,
      reason: raw.activity?.reason ?? null,
    },
    hold: raw.hold ?? null,
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    kind: raw.kind ?? null,
    auto_dispatch: raw.auto_dispatch ?? null,
    task_subtask_count: Number(raw.task_subtask_count) || 1,
    updatedAt: raw.updatedAt ?? null,
    demo: Boolean(raw.demo),
    ...(actions ? { actions } : {}),
  };
}

/**
 * Validate and normalize a board document.
 * Fetch failures must pass through `fetchError` — never as empty cards.
 *
 * @returns {{ ok: true, payload: { columns: Array, cards: Array, generatedAt?: string } }
 *         | { ok: false, error: { code: string, message: string }, payload: null }}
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
    },
  };
}

/**
 * Default local pause action derived from Observer auto_dispatch.
 * Only the local adapter should invent this — remote sources send `actions`.
 */
export function localPauseAction(card) {
  const holdOff =
    card.auto_dispatch?.enabled === false || card.activity?.state === "hold";
  const available = card.auto_dispatch?.available !== false;
  if (card.phase === "merged" || card.demo) return null;
  return {
    id: "pause",
    label: holdOff ? "Resume" : "Pause",
    enabled: available,
    reason: available ? null : "Pause is unavailable for this card",
    holdNext: holdOff,
  };
}

export function withLocalActions(card) {
  if (Array.isArray(card.actions)) return card;
  const pause = localPauseAction(card);
  return {
    ...card,
    actions: pause ? [pause] : [],
  };
}
