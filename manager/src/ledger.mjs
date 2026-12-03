import { listJsonFiles, readJson, writeJson, ensureDir } from "./fsutil.mjs";
import { getPaths, statePath, taskDir } from "./paths.mjs";

export function emptyTask(
  key,
  { title = "", issueVersion = "1", tracker = "fixture", projectId = null } = {},
) {
  return {
    key,
    title,
    tracker,
    projectId: projectId ?? null,
    phase: "open",
    blocked: null,
    plan: null,
    subtasks: [],
    runs: [],
    prs: [],
    pendingApprovals: [],
    issueVersion,
    lastSeenIssueVersion: issueVersion,
    /** Prevents re-launching the same phase until input changes. */
    sessionAttempt: null,
    /** After the current session finishes, do not launch the next one. */
    holdNext: false,
    humanReply: null,
    openAgentId: null,
    lastDeferred: null,
    updatedAt: new Date().toISOString(),
  };
}

/** Legacy phase name from before the merged terminal column. */
function normalizeTask(task) {
  if (!task) return null;
  if (task.phase === "done") task.phase = "merged";
  return task;
}

export function loadTask(key) {
  return normalizeTask(readJson(statePath(key), null));
}

export function saveTask(task) {
  const { STATE_DIR } = getPaths();
  ensureDir(STATE_DIR);
  ensureDir(taskDir(task.key));
  task.updatedAt = new Date().toISOString();
  writeJson(statePath(task.key), task);
  return task;
}

export function listTasks() {
  const { STATE_DIR } = getPaths();
  return listJsonFiles(STATE_DIR)
    .map((file) => normalizeTask(readJson(file)))
    .filter(Boolean)
    .sort((a, b) => a.key.localeCompare(b.key));
}

export function upsertAssigned(issue) {
  const existing = loadTask(issue.key);
  if (existing) {
    existing.title = issue.title ?? existing.title;
    existing.lastSeenIssueVersion = issue.version ?? existing.lastSeenIssueVersion;
    if (issue.tracker) existing.tracker = issue.tracker;
    if (issue.projectId && !existing.projectId) existing.projectId = issue.projectId;
    if (
      existing.plan &&
      issue.version &&
      existing.plan.basedOn !== issue.version &&
      existing.phase === "open"
    ) {
      existing.plan = null;
    }
    return saveTask(existing);
  }
  return saveTask(
    emptyTask(issue.key, {
      title: issue.title ?? issue.key,
      issueVersion: issue.version ?? "1",
      tracker: issue.tracker ?? "fixture",
      projectId: issue.projectId ?? null,
    }),
  );
}

export function hasRunningRun(task) {
  return task.runs.some((run) => run.status === "running");
}

export function addRun(task, run) {
  task.runs.push(run);
  return task;
}

export function finishRun(task, runId, status = "finished") {
  const run = task.runs.find((r) => r.id === runId);
  if (run) {
    run.status = status;
    run.finishedAt = new Date().toISOString();
  }
  return task;
}

export function queueApproval(task, approval) {
  const existing = task.pendingApprovals.find((a) => a.id === approval.id);
  if (existing) return existing;
  task.pendingApprovals.push({
    ...approval,
    status: "pending",
    createdAt: new Date().toISOString(),
  });
  task.blocked = "approval";
  return approval;
}

export function getApproval(task, approvalId) {
  return task.pendingApprovals.find((a) => a.id === approvalId) ?? null;
}

export function setApprovalStatus(task, approvalId, status) {
  const approval = getApproval(task, approvalId);
  if (!approval) return null;
  approval.status = status;
  approval.resolvedAt = new Date().toISOString();
  if (status === "accepted" || status === "rejected") {
    const stillPending = task.pendingApprovals.some((a) => a.status === "pending");
    if (!stillPending && task.blocked === "approval") {
      task.blocked = null;
    }
  }
  return approval;
}

export function syncPrs(task, prStatuses) {
  task.prs = prStatuses.map((pr) => ({
    id: pr.id,
    repoId: pr.repoId,
    draft: pr.draft,
    ready: !pr.draft,
    ci: pr.ci,
    behind: pr.behind,
    comments: pr.comments ?? [],
    approved: pr.approved ?? false,
    merged: pr.merged ?? false,
    url: pr.url ?? null,
  }));
  return task;
}
