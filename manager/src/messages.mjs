import { loadTask, saveTask, hasRunningRun, addRun } from "./ledger.mjs";
import { appendTranscript } from "./pipeline.mjs";
import { ensureScratch } from "./git/scratch.mjs";
import { clearAttempt } from "./machine.mjs";

/**
 * Chat message into a task session.
 * With agentId + live resume → Agent.resume.
 * Without key / deferred → store in transcript only.
 */
export async function postTaskMessage(key, text, deps) {
  const task = loadTask(key);
  if (!task) throw new Error(`Unknown task: ${key}`);
  const message = String(text ?? "").trim();
  if (!message) throw new Error("Empty message");

  appendTranscript(key, { role: "you", text: message });

  const running = hasRunningRun(task);
  const agentId =
    task.runs?.slice().reverse().find((r) => r.agentId)?.agentId ??
    task.openAgentId;

  // Open phase: prefer resume of the analysis agent
  if (task.phase === "open" && agentId && deps.session?.resume && !running) {
    const result = await deps.session.resume({
      key,
      agentId,
      message,
      cwd: ensureScratch(key),
    });
    task.humanReply = null;
    clearAttempt(task);
    if (result.status === "running" || result.status === "finished") {
      addRun(task, {
        id: `${agentId}-msg-${Date.now()}`,
        agentId,
        phase: "open",
        status: result.status === "finished" ? "finished" : "running",
        provider: result.provider ?? deps.session?.kind ?? null,
        modelId: result.modelId ?? deps.session?.modelId ?? null,
        subtaskId: result.subtaskId ?? null,
        startedAt: new Date().toISOString(),
        finishedAt: result.status === "finished" ? new Date().toISOString() : undefined,
      });
    } else if (result.status === "deferred") {
      task.lastDeferred = {
        phase: "open",
        reason: result.reason,
        at: new Date().toISOString(),
      };
      // Keep text for next tick follow-up when key appears
      task.humanReply = message;
    }
    saveTask(task);
    return { ok: true, mode: result.status === "deferred" ? "stored" : "resumed", agentId };
  }

  // Other phases / no agent: store as humanReply and clear attempt so tick can react
  task.humanReply = message;
  clearAttempt(task);
  saveTask(task);
  return { ok: true, mode: "stored", agentId: agentId ?? null };
}
