import { createLocalBoardClient } from "./clients/local-board.js";
import { createLocalChatClient } from "./clients/local-chat.js";
import { createHttpBoardClient } from "./clients/http-board.js";
import { createSdkChatClient } from "./clients/sdk-chat.js";

/**
 * Integrator seam: swap board/chat sources here only.
 * Paths stay relative to the shell origin — never hard-code host or port.
 *
 * Modes:
 * - `local` (default): existing manager ledger routes
 * - `sdk`: session SDK contract (used by `npm run serve:fixture`)
 *
 * Later upstream swap: point SDK_PATHS at same-origin reverse-proxy routes and
 * set WRITE_INTENT to the write-intent header your gateway expects. Do not
 * relax Host/Origin checks and do not bake machine-specific hosts into this file.
 */
export const SOURCE_MODE = "local";

export const WRITE_INTENT = {
  name: "x-jarvis-intent",
  value: "fixture",
};

export const BOARD_PATHS = {
  subtasks: "/api/subtasks",
  action: "/api/board/cards/:cardKey/actions/:actionId",
};

export const SDK_PATHS = {
  target: "/api/chat/target",
  history: "/api/chat/history",
  create: "/api/chat/session/create",
  resume: "/api/agent/resume",
  ws: "/api/chat/session-ws",
};

export function createClients(mode = SOURCE_MODE) {
  if (mode === "sdk") {
    const board = createHttpBoardClient({ paths: BOARD_PATHS });
    const chat = createSdkChatClient({
      paths: SDK_PATHS,
      writeIntent: WRITE_INTENT,
    });
    return { board, chat, mode };
  }
  const board = createLocalBoardClient();
  const chat = createLocalChatClient({ boardClient: board });
  return { board, chat, mode };
}
