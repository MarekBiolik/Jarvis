/**
 * Pure chat transcript model — no DOM.
 * Re-exports mapping helpers used by the SDK chat client.
 */
export {
  agentKey,
  toolKey,
  mergeEventsById,
  mergeMessagesById,
  eventsToMessages,
  applyLiveEvent,
  decisionsFromSnapshot,
  isSdkSession,
  isSdkBackend,
  primaryStreaming,
  eventToMessage,
} from "../../../lib/sdk-chat-map.js";
