import {
  normalizeBoardPayload,
  withLocalActions,
} from "../lib/board-contract.js";
import { apiJson } from "../lib/http.js";

/**
 * Board client backed by the local manager `GET /api/subtasks`.
 */
export function createLocalBoardClient({ fetchBoard } = {}) {
  const load = fetchBoard ?? (() => apiJson("/api/subtasks"));
  let lastOk = null;
  const listeners = new Set();

  function emit(state) {
    for (const fn of listeners) fn(state);
  }

  async function refresh() {
    try {
      const raw = await load();
      const result = normalizeBoardPayload(raw);
      if (!result.ok) {
        const state = {
          status: lastOk ? "error" : "error",
          error: result.error,
          payload: lastOk,
          initial: !lastOk,
        };
        emit(state);
        return state;
      }
      const payload = {
        ...result.payload,
        cards: result.payload.cards.map(withLocalActions),
      };
      lastOk = payload;
      const state = {
        status: payload.cards.length ? "ready" : "empty",
        error: null,
        payload,
        initial: false,
      };
      emit(state);
      return state;
    } catch (err) {
      const error = {
        code: err.code || "board_unavailable",
        message: err.message || String(err),
      };
      const state = {
        status: "error",
        error,
        payload: lastOk,
        initial: !lastOk,
      };
      emit(state);
      return state;
    }
  }

  async function runAction(cardKey, actionId, { holdNext } = {}) {
    const card = lastOk?.cards?.find((c) => c.key === cardKey);
    if (!card) {
      return { ok: false, error: { code: "unknown_card", message: "Card not loaded" } };
    }
    const action = (card.actions ?? []).find((a) => a.id === actionId);
    if (!action) {
      return {
        ok: false,
        error: { code: "unsupported_action", message: `Action ${actionId} is not supported` },
        wrote: false,
      };
    }
    if (!action.enabled) {
      return {
        ok: false,
        error: {
          code: "action_disabled",
          message: action.reason || "Action disabled",
        },
        wrote: false,
      };
    }
    if (actionId !== "pause") {
      return {
        ok: false,
        error: { code: "unsupported_action", message: `Action ${actionId} is not supported` },
        wrote: false,
      };
    }
    const nextHold =
      holdNext != null ? Boolean(holdNext) : !(action.holdNext === true);
    await apiJson(`/api/tasks/${encodeURIComponent(card.task)}/hold`, {
      method: "POST",
      body: { holdNext: nextHold },
    });
    await refresh();
    return { ok: true, wrote: true };
  }

  return {
    kind: "local",
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    refresh,
    runAction,
    getSnapshot() {
      if (!lastOk) {
        return { status: "loading", error: null, payload: null, initial: true };
      }
      return {
        status: lastOk.cards.length ? "ready" : "empty",
        error: null,
        payload: lastOk,
        initial: false,
      };
    },
  };
}
