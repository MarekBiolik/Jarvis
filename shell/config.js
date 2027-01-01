import { createHttpBoardClient } from "./clients/http-board.js";
import { createSdkChatClient } from "./clients/sdk-chat.js";

/** Default same-origin paths from contract v1. Overridable via /shell-config.json. */
export const DEFAULT_PATHS = {
  board: "/api/board",
  boardAction: "/api/board/cards/:cardKey/actions/:actionId",
  noticeAction: "/api/board/notices/:noticeId/actions/:actionId",
  boardFormAction: "/api/board/actions/:actionId",
  target: "/api/chat/target",
  history: "/api/chat/history",
  create: "/api/chat/session/create",
  resume: "/api/chat/session/resume",
  ws: "/api/chat/session-ws",
  legacyWs: "/api/chat/ws",
  legacyResume: "/api/agent/resume",
  recovery: "/api/chat/recovery-answer",
};

export const SUPPORTED_CONTRACT_VERSION = 1;

/**
 * Load runtime host config. Never edit this file for host swaps.
 * @returns {Promise<{ config: object, error?: { code: string, message: string } }>}
 */
export async function loadShellConfig() {
  let raw;
  try {
    const res = await fetch("/shell-config.json", { cache: "no-store" });
    if (!res.ok) {
      return {
        config: null,
        error: {
          code: "shell_config_unavailable",
          message: `Shell config HTTP ${res.status}`,
        },
      };
    }
    raw = await res.json();
  } catch (err) {
    return {
      config: null,
      error: {
        code: "shell_config_unavailable",
        message: err.message || "Failed to load /shell-config.json",
      },
    };
  }
  const version = Number(raw?.contractVersion);
  if (!Number.isInteger(version) || version !== SUPPORTED_CONTRACT_VERSION) {
    return {
      config: null,
      error: {
        code: "unsupported_contract",
        message: `Unsupported contractVersion ${raw?.contractVersion}; shell expects ${SUPPORTED_CONTRACT_VERSION}`,
      },
    };
  }
  const features = {
    board: raw.features?.board === true,
    chat: raw.features?.chat === true,
    sessions: raw.features?.sessions === true,
    workbench: raw.features?.workbench === true,
    settings: raw.features?.settings === true,
    orbit: raw.features?.orbit === true,
    automation: raw.features?.automation === true,
    automationScanStart: raw.features?.automationScanStart === true,
    previewInMine: raw.features?.previewInMine === true,
  };
  const paths = { ...DEFAULT_PATHS, ...(raw.paths ?? {}) };
  const writeIntent = raw.writeIntent?.name
    ? {
        name: String(raw.writeIntent.name),
        value: String(raw.writeIntent.value ?? "1"),
      }
    : { name: "X-Board-Intent", value: "1" };
  return {
    config: {
      contractVersion: version,
      readOnly: raw.readOnly === true,
      allowSettingsWrite: raw.allowSettingsWrite === true,
      writeIntent,
      chatWriteIntent: raw.chatWriteIntent?.name
        ? { name: String(raw.chatWriteIntent.name), value: String(raw.chatWriteIntent.value ?? "1") }
        : writeIntent,
      features,
      paths,
    },
  };
}

export function createClients(config) {
  const board = createHttpBoardClient({
    paths: {
      board: config.paths.board,
      action: config.paths.boardAction,
      noticeAction: config.paths.noticeAction,
      boardAction: config.paths.boardFormAction,
    },
    readOnly: config.readOnly,
    writeIntent: config.writeIntent,
  });
  const chat = createSdkChatClient({
    paths: {
      target: config.paths.target,
      history: config.paths.history,
      create: config.paths.create,
      resume: config.paths.resume,
      ws: config.paths.ws,
      legacyWs: config.paths.legacyWs,
      legacyResume: config.paths.legacyResume,
      recovery: config.paths.recovery,
    },
    writeIntent: config.chatWriteIntent ?? config.writeIntent,
    readOnly: config.readOnly,
    previewInMine: config.features.previewInMine,
  });
  return { board, chat };
}
