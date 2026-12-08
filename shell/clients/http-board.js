import { normalizeBoardPayload } from "../lib/board-contract.js";
import { apiJson } from "../lib/http.js";

/**
 * Canonical HTTP board client. Paths are relative to the shell origin.
 */
export function createHttpBoardClient({
  paths = {
    board: "/api/board",
    action: "/api/board/cards/:cardKey/actions/:actionId",
    noticeAction: "/api/board/notices/:noticeId/actions/:actionId",
    boardAction: "/api/board/actions/:actionId",
  },
  readOnly = false,
  writeIntent = { name: "X-Board-Intent", value: "1" },
} = {}) {
  let lastOk = null;
  let lastStatus = "loading";
  const listeners = new Set();

  function emit(state) {
    lastStatus = state.status;
    for (const fn of listeners) fn(state);
  }

  function writesBlocked(reason = "Board writes unavailable") {
    if (readOnly) {
      return {
        ok: false,
        error: { code: "read_only", message: "Board is read-only" },
        wrote: false,
      };
    }
    if (lastStatus === "error") {
      return {
        ok: false,
        error: { code: "stale_board", message: reason },
        wrote: false,
      };
    }
    return null;
  }

  function actionPath(template, vars) {
    let out = template;
    for (const [key, value] of Object.entries(vars)) {
      out = out.replace(`:${key}`, encodeURIComponent(value));
    }
    return out;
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

  async function postAction(urlPath, body) {
    try {
      const data = await apiJson(urlPath, {
        method: "POST",
        body: body ?? {},
        writeIntent,
      });
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: err.code || err.body?.error?.code || "action_failed",
          message: err.message || "Action failed",
          fields: err.body?.error?.fields,
        },
        wrote: false,
      };
    }
  }

  async function runAction(cardKey, actionId, { body } = {}) {
    const blocked = writesBlocked("Cannot write against a stale board snapshot");
    if (blocked) return blocked;
    const card = lastOk?.cards?.find((c) => c.key === cardKey);
    if (!card) {
      return {
        ok: false,
        error: { code: "unknown_card", message: "Card not loaded" },
        wrote: false,
      };
    }
    const action = (card.actions ?? []).find((a) => a.id === actionId);
    if (!action) {
      return {
        ok: false,
        error: {
          code: "unsupported_action",
          message: `Action ${actionId} is not supported`,
        },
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
    const urlPath = actionPath(
      paths.action ||
        "/api/board/cards/:cardKey/actions/:actionId",
      { cardKey, actionId },
    );
    const result = await postAction(urlPath, body ?? { actionId });
    if (!result.ok) return result;
    if (body?.stage === "preview") {
      return { ok: true, wrote: false, preview: result.data, action };
    }
    await refresh();
    return { ok: true, wrote: true, data: result.data };
  }

  async function runNoticeAction(noticeId, actionId, { body } = {}) {
    const blocked = writesBlocked("Cannot write against a stale board snapshot");
    if (blocked) return blocked;
    const urlPath = actionPath(
      paths.noticeAction ||
        "/api/board/notices/:noticeId/actions/:actionId",
      { noticeId, actionId },
    );
    const result = await postAction(urlPath, body ?? {});
    if (!result.ok) return result;
    await refresh();
    return { ok: true, wrote: true, data: result.data };
  }

  async function runBoardAction(actionId, { body } = {}) {
    const blocked = writesBlocked("Cannot write against a stale board snapshot");
    if (blocked) return blocked;
    const urlPath = actionPath(
      paths.boardAction || "/api/board/actions/:actionId",
      { actionId },
    );
    const result = await postAction(urlPath, body ?? {});
    if (!result.ok) return result;
    await refresh();
    return { ok: true, wrote: true, data: result.data };
  }

  return {
    kind: "http",
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    refresh,
    runAction,
    runNoticeAction,
    runBoardAction,
    getSnapshot() {
      if (!lastOk) {
        return {
          status: lastStatus === "error" ? "error" : "loading",
          error: lastStatus === "error"
            ? { code: "board_unavailable", message: "Board unavailable" }
            : null,
          payload: null,
          initial: true,
        };
      }
      if (lastStatus === "error") {
        return {
          status: "error",
          error: { code: "board_unavailable", message: "Board refresh failed" },
          payload: lastOk,
          initial: false,
        };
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
