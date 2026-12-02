import { getApproval, loadTask, saveTask, setApprovalStatus } from "./ledger.mjs";
import { stepTask } from "./machine.mjs";

export function acceptApproval(key, approvalId, deps) {
  const task = loadTask(key);
  if (!task) throw new Error(`Unknown task: ${key}`);
  const approval = getApproval(task, approvalId);
  if (!approval) throw new Error(`Unknown approval: ${approvalId}`);
  if (approval.status !== "pending") {
    throw new Error(`Approval ${approvalId} is ${approval.status}`);
  }
  setApprovalStatus(task, approvalId, "accepted");
  saveTask(task);
  return stepTask(key, deps);
}

export function rejectApproval(key, approvalId) {
  const task = loadTask(key);
  if (!task) throw new Error(`Unknown task: ${key}`);
  const approval = getApproval(task, approvalId);
  if (!approval) throw new Error(`Unknown approval: ${approvalId}`);
  setApprovalStatus(task, approvalId, "rejected");
  saveTask(task);
  return task;
}

export function listPendingApprovals(tasks) {
  return tasks.flatMap((task) =>
    (task.pendingApprovals ?? [])
      .filter((a) => a.status === "pending")
      .map((a) => ({
        taskKey: task.key,
        id: a.id,
        kind: a.kind,
        draft: a.draft,
        meta: a.meta,
        createdAt: a.createdAt,
      })),
  );
}
