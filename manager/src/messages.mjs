import { loadTask, saveTask, hasRunningRun, addRun } from "./ledger.mjs";
import { appendTranscript } from "./pipeline.mjs";
import { ensureScratch } from "./git/scratch.mjs";
import { clearAttempt } from "./machine.mjs";

function latestAgentId(task) {
  return (
    task.runs?.slice().reverse().find((r) => r.agentId)?.agentId ??
    task.openAgentId ??
    null
  );
}

/**
 * Chat → session seam (Cezar-style).
 * - Resumable agent + idle → resume immediately (any phase).
 * - Otherwise → store follow-up; tick continues the current phase with humanReply in the prompt.
 * Chat does not interpret phase.
 */
export async function postTaskMessage(key, text, deps) {
  const task = loadTask(key);
  if (!task) throw new Error(`Unknown task: ${key}`);
  const message = String(text ?? "").trim();
  if (!message) throw new Error("Empty message");

  appendTranscript(key, { role: "you", text: message });

  const running = hasRunningRun(task);
  const agentId = latestAgentId(task);

  if (agentId && deps.session?.resume && !running) {
    const result = await deps.session.resume({
      key,
      agentId,
      message,
      cwd: ensureScratch(key),
      extra: { phase: task.phase },
    });
    clearAttempt(task);
    if (task.blocked === "no_artifact") task.blocked = null;

    if (result.status === "running" || result.status === "finished") {
      task.humanReply = null;
      addRun(task, {
        id: `${agentId}-msg-${Date.now()}`,
        agentId,
        phase: task.phase,
        status: result.status === "finished" ? "finished" : "running",
        provider: result.provider ?? deps.session?.kind ?? null,
        modelId: result.modelId ?? deps.session?.modelId ?? null,
        subtaskId: result.subtaskId ?? null,
        startedAt: new Date().toISOString(),
        finishedAt: result.status === "finished" ? new Date().toISOString() : undefined,
      });
      saveTask(task);
      return { ok: true, mode: "resumed", agentId };
    }

    if (result.status === "deferred") {
      task.lastDeferred = {
        phase: task.phase,
        reason: result.reason,
        at: new Date().toISOString(),
      };
      task.humanReply = message;
      saveTask(task);
      return { ok: true, mode: "stored", agentId };
    }
  }

  // No idle session to resume → continue current phase on next tick
  task.humanReply = message;
  clearAttempt(task);
  if (task.blocked === "no_artifact") task.blocked = null;
  saveTask(task);
  return { ok: true, mode: "continue", agentId: agentId ?? null };
}
