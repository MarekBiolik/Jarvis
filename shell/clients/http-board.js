import { normalizeBoardPayload } from "../lib/board-contract.js";
import { apiJson } from "../lib/http.js";

/**
 * Canonical HTTP board client. Paths are relative to the shell origin.
 */
export function createHttpBoardClient({
  paths = { board: "/api/board" },
  readOnly = false,
} = {}) {
  let lastOk = null;
  const listeners = new Set();

  function emit(state) {
    for (const fn of listeners) fn(state);
  }

  async function refresh() {
    try {
      const raw = await apiJson(paths.board);
      const result = normalizeBoardPayload(raw);
      if (!result.ok) {
        const state = {
          status: "error",
          error: result.error,
          payload: lastOk,
          initial: !lastOk,
        };
        emit(state);
        return state;
      }
      lastOk = result.payload;
      const state = {
        status: result.payload.cards.length ? "ready" : "empty",
        error: null,
        payload: result.payload,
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

  async function runAction(cardKey, actionId) {
    if (readOnly) {
      return {
        ok: false,
        error: { code: "read_only", message: "Board is read-only" },
        wrote: false,
      };
    }
    const card = lastOk?.cards?.find((c) => c.key === cardKey);
    if (!card) {
      return { ok: false, error: { code: "unknown_card", message: "Card not loaded" }, wrote: false };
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
        error: { code: "action_disabled", message: action.reason || "Action disabled" },
        wrote: false,
      };
    }
    const path = paths.action
      ? paths.action
          .replace(":cardKey", encodeURIComponent(cardKey))
          .replace(":actionId", encodeURIComponent(actionId))
      : `/api/board/cards/${encodeURIComponent(cardKey)}/actions/${encodeURIComponent(actionId)}`;
    await apiJson(path, { method: "POST", body: { actionId } });
    await refresh();
    return { ok: true, wrote: true };
  }

  return {
    kind: "http",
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
