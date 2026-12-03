import { listTasks, hasRunningRun } from "./ledger.mjs";

const COLUMNS = ["open", "implement", "verify", "maintain", "merged"];

function badge(task) {
  if (hasRunningRun(task)) return "running";
  if (task.blocked) return "blocked";
  return "idle";
}

export function boardPayload(tasks = listTasks()) {
  const columns = Object.fromEntries(COLUMNS.map((c) => [c, []]));
  for (const task of tasks) {
    const col = columns[task.phase] ? task.phase : "open";
    columns[col].push({
      key: task.key,
      title: task.title,
      phase: task.phase,
      blocked: task.blocked,
      badge: badge(task),
      subtasks: (task.subtasks ?? []).map((s) => ({
        id: s.id,
        status: s.status,
      })),
      prs: (task.prs ?? []).map((p) => ({
        id: p.id,
        repoId: p.repoId,
        draft: p.draft,
        ci: p.ci,
      })),
      pendingApprovals: (task.pendingApprovals ?? [])
        .filter((a) => a.status === "pending")
        .map((a) => ({ id: a.id, kind: a.kind })),
      updatedAt: task.updatedAt,
    });
  }
  return { columns, generatedAt: new Date().toISOString() };
}
