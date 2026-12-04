import { createLocalBoardClient } from "./clients/local-board.js";
import { createLocalChatClient } from "./clients/local-chat.js";
import { createHttpBoardClient } from "./clients/http-board.js";
import { createHttpChatClient } from "./clients/http-chat.js";

/**
 * Integrator seam: swap board/chat sources here only.
 * Paths stay relative to the shell origin — never hard-code host or port.
 *
 * Modes:
 * - `local` (default): existing manager ledger routes
 * - `http`: canonical HTTP + WebSocket contract (used by `npm run serve:fixture`)
 */
export const SOURCE_MODE = "local";

export const HTTP_PATHS = {
  board: {
    subtasks: "/api/subtasks",
    action: "/api/board/cards/:cardKey/actions/:actionId",
  },
  chat: {
    target: "/api/chat/target",
    history: "/api/chat/history",
    message: "/api/chat/message",
    decide: "/api/chat/decide",
    create: "/api/chat/sessions",
    resume: "/api/chat/sessions/resume",
    ws: "/api/chat/ws",
  },
};

export function createClients(mode = SOURCE_MODE) {
  if (mode === "http") {
    const board = createHttpBoardClient({ paths: HTTP_PATHS.board });
    const chat = createHttpChatClient({ paths: HTTP_PATHS.chat });
    return { board, chat, mode };
  }
  const board = createLocalBoardClient();
  const chat = createLocalChatClient({ boardClient: board });
  return { board, chat, mode };
}
