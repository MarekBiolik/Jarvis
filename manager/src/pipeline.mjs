import fs from "node:fs";
import path from "node:path";
import { listTasks, hasRunningRun } from "./ledger.mjs";
import { listPendingApprovals } from "./approvals.mjs";
import { taskDir } from "./paths.mjs";
import { readJson } from "./fsutil.mjs";
import { usageSummary } from "./usage.mjs";

const ACTIVE_COLUMNS = ["open", "implement", "verify", "maintain", "merged"];

function badge(task) {
  if (hasRunningRun(task)) return "running";
  if (task.blocked) return "blocked";
  if (task.runs?.some((r) => r.status === "error")) return "error";
  return "idle";
}

function latestRun(task) {
  if (!task.runs?.length) return null;
  return task.runs[task.runs.length - 1];
}

function readTranscriptTail(key, limit = 40) {
  const file = path.join(taskDir(key), "transcript.jsonl");
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  const slice = lines.slice(-limit);
  const out = [];
  for (const line of slice) {
    try {
      out.push(JSON.parse(line));
    } catch {
      out.push({ role: "system", text: line });
    }
  }
  return out;
}

function issueUrlFor(task) {
  const key = String(task.key ?? "");
  const base = String(process.env.JIRA_BASE_URL ?? "").replace(/\/$/, "");
  if (base && /^[A-Z][A-Z0-9]+-\d+$/i.test(key)) {
    return `${base}/browse/${encodeURIComponent(key)}`;
  }
  return null;
}

function cardFromTask(task) {
  const run = latestRun(task);
  return {
    key: task.key,
    title: task.title,
    phase: task.phase,
    blocked: task.blocked,
    projectId: task.projectId ?? null,
    issueUrl: issueUrlFor(task),
    holdNext: Boolean(task.holdNext),
    badge: badge(task),
    fault: task.runs?.some((r) => r.status === "error") ?? false,
    sessionAttempt: task.sessionAttempt ?? null,
    lastDeferred: task.lastDeferred ?? null,
    humanReply: task.humanReply ?? null,
    subtasks: (task.subtasks ?? []).map((s) => ({
      id: s.id,
      title: s.title ?? s.id,
      status: s.status,
      repoIds: Array.isArray(s.repoIds) ? s.repoIds : [],
    })),
    prs: (task.prs ?? []).map((p) => ({
      id: p.id,
      repoId: p.repoId,
      draft: p.draft,
      ci: p.ci,
      behind: p.behind ?? false,
      approved: p.approved ?? false,
      merged: p.merged ?? false,
      url: p.url ?? null,
    })),
    pendingApprovals: (task.pendingApprovals ?? [])
      .filter((a) => a.status === "pending")
      .map((a) => ({
        id: a.id,
        kind: a.kind,
        draft: a.draft,
        meta: a.meta ?? {},
      })),
    runs: (task.runs ?? []).map((r) => ({
      id: r.id,
      phase: r.phase,
      status: r.status,
      agentId: r.agentId ?? null,
      provider: r.provider ?? null,
      modelId: r.modelId ?? null,
      subtaskId: r.subtaskId ?? null,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
    })),
    session: run
      ? {
          id: run.agentId ?? run.id,
          agentId: run.agentId ?? null,
          status: run.status,
          phase: run.phase,
          provider: run.provider ?? null,
          modelId: run.modelId ?? null,
        }
      : null,
    usage: usageSummary(task.key),
    transcript: readTranscriptTail(task.key),
    updatedAt: task.updatedAt,
  };
}

/**
 * Rich payload for the chat UI and LED board (includes merged).
 */
export function pipelinePayload(tasks = listTasks()) {
  const columns = Object.fromEntries(ACTIVE_COLUMNS.map((c) => [c, []]));
  for (const task of tasks) {
    const col = columns[task.phase] ? task.phase : "open";
    columns[col].push(cardFromTask(task));
  }
  return {
    columns,
    approvals: listPendingApprovals(tasks.filter((t) => t.phase !== "merged")),
    generatedAt: new Date().toISOString(),
  };
}

export function appendTranscript(key, entry) {
  const file = path.join(taskDir(key), "transcript.jsonl");
  const line = JSON.stringify({
    ...entry,
    at: entry.at ?? new Date().toISOString(),
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${line}\n`, "utf8");
}

export function readRunStatus(key) {
  return readJson(path.join(taskDir(key), "run-status.json"), null);
}

export function writeRunStatus(key, status) {
  const file = path.join(taskDir(key), "run-status.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(status, null, 2)}\n`, "utf8");
}

export function clearRunStatus(key) {
  const file = path.join(taskDir(key), "run-status.json");
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

export { cardFromTask, readTranscriptTail };
