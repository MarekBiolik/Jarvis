/** Pure helpers for chat view behaviour (scroll, paste chips, form tiles). */

export const PASTE_CHIP_LINES = 8;
export const LONG_CODE_LINES = 8;

/** Stay pinned to bottom only when the reader is already near it. */
export function computeStickToBottom(distanceFromBottom, threshold = 48) {
  return Number(distanceFromBottom) < threshold;
}

/** Collapse a paste into a chip when it has enough lines. */
export function shouldCollapsePaste(text, lineThreshold = PASTE_CHIP_LINES) {
  const value = String(text ?? "");
  if (!value.trim()) return false;
  const lines = value.replace(/\r\n/g, "\n").split("\n");
  return lines.length >= lineThreshold;
}

/** Count non-empty lines for chip labels. */
export function countPasteLines(text) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return Math.max(lines.length, 1);
}

/**
 * Flatten composer draft + paste chips into one outbound message.
 * Each chip becomes a fenced block so the thread can collapse it again.
 */
export function flattenComposerParts(draft, chips = []) {
  const parts = [];
  for (const chip of chips) {
    const body = String(chip?.text ?? "").replace(/\n$/, "");
    if (!body.trim()) continue;
    parts.push("```text\n" + body + "\n```");
  }
  const prompt = String(draft ?? "").trim();
  if (prompt) parts.push(prompt);
  return parts.join("\n\n");
}

/** Host sessions that are not the live session (for the history menu). */
export function otherHostSessions(hostSessions, activeId) {
  const active = activeId != null ? String(activeId) : null;
  return (hostSessions ?? [])
    .map((s) => (typeof s === "string" ? s : s?.id))
    .filter((id) => id && id !== active);
}

export function recoveryReason(session) {
  if (!session || typeof session !== "object") return null;
  const attention = session.attention;
  if (attention?.kind === "error") return "Session error requires review";
  if (session.state === "interrupted" || session.state === "stopped") {
    if (attention?.kind === "waiting") return "Interrupted session has an unanswered question";
    if (Object.values(session.commands ?? {}).some((command) =>
      command?.state !== "accepted" && !command?.reconciledBy)) return "Prompt delivery outcome is unknown";
    if (session.state === "interrupted") return "Interrupted session process state is unverified";
  }
  return null;
}
