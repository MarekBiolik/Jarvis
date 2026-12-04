import { listTasks, hasRunningRun } from "./ledger.mjs";

/** Mine phases exported to the board (Observer names). */
export const MINE_COLUMN_DEFS = [
  { id: "open", label: "OPEN" },
  { id: "implement", label: "IMPLEMENT" },
  { id: "verification", label: "VERIFY" },
  { id: "pr-maintain", label: "MAINTAIN" },
  { id: "merged", label: "MERGED" },
];

const PHASE_TO_BOARD = {
  open: "open",
  implement: "implement",
  verify: "verification",
  maintain: "pr-maintain",
  merged: "merged",
};

const BOARD_TO_LEDGER = {
  open: "open",
  implement: "implement",
  verification: "verify",
  "pr-maintain": "maintain",
  merged: "merged",
};

export function mapPhaseToBoard(phase) {
  return PHASE_TO_BOARD[phase] ?? "open";
}

export function mapPhaseToLedger(phase) {
  return BOARD_TO_LEDGER[phase] ?? phase;
}

export function issueUrlFor(task) {
  const key = String(task.key ?? "");
  const base = String(process.env.JIRA_BASE_URL ?? "").replace(/\/$/, "");
  if (base && /^[A-Z][A-Z0-9]+-\d+$/i.test(key)) {
    return `${base}/browse/${encodeURIComponent(key)}`;
  }
  return null;
}

function providerKind(provider) {
  const p = String(provider ?? "").toLowerCase();
  if (p.includes("copilot")) return "copilot";
  if (p.includes("grok")) return "grok";
  if (p.includes("claude") || p.includes("anthropic")) return "claude";
  return "other";
}

function activityState(task) {
  if (task.holdNext || task.blocked === "held") return "hold";
  if (task.fault || task.runs?.some((r) => r.status === "error")) return "error";
  if (
    (task.pendingApprovals ?? []).some((a) => a.status === "pending") ||
    task.blocked === "approval"
  ) {
    return "waiting";
  }
  if (hasRunningRun(task) || task.session?.status === "running") return "working";
  return "idle";
}

function holdObject(task) {
  if (!(task.holdNext || task.blocked === "held")) return null;
  return {
    reason: "Paused — no further agent launches",
    resume: "Toggle auto-dispatch on the card",
    at: task.updatedAt ?? new Date().toISOString(),
  };
}

function sessionsFromTask(task) {
  return (task.runs ?? []).map((r) => ({
    id: r.agentId ?? r.id,
    status: r.status,
    provider: r.provider ?? null,
    modelId: r.modelId ?? null,
    subtaskId: r.subtaskId ?? null,
    offline: false,
    ended: Boolean(r.finishedAt) && r.status !== "running",
  }));
}

function prUrlForSubtask(task, sub) {
  const prs = (task.prs ?? []).filter((p) => !p.merged);
  if (!prs.length) return null;
  const repoIds = sub.repoIds ?? [];
  const match =
    (repoIds.length
      ? prs.find((p) => repoIds.includes(p.repoId))
      : null) ?? prs[0];
  if (typeof match.url === "string" && /^https?:\/\//i.test(match.url)) {
    return match.url;
  }
  return null;
}

function subtaskRows(task) {
  const list = Array.isArray(task.subtasks) ? task.subtasks : [];
  if (!list.length) {
    return [
      {
        id: "default",
        title: task.title || "default",
        status: "pending",
        repoIds: [],
        synthetic: true,
      },
    ];
  }
  return list.map((s) => ({
    id: s.id,
    title: s.title ?? s.id,
    status: s.status ?? "pending",
    repoIds: Array.isArray(s.repoIds) ? s.repoIds : [],
    synthetic: false,
  }));
}

/**
 * Project one ledger task into Observer-shaped board card(s) (one per subtask).
 */
export function cardsFromTask(task) {
  const subs = subtaskRows(task);
  const phase = mapPhaseToBoard(task.phase);
  const project = String(task.projectId || task.key || "—");
  const jira_url = issueUrlFor(task);
  const state = activityState(task);
  const hold = holdObject(task);
  const sessions = sessionsFromTask(task);
  const since = task.updatedAt ?? new Date().toISOString();
  const kind = providerKind(
    task.session?.provider ?? task.runs?.[task.runs.length - 1]?.provider,
  );
  const holdNext = Boolean(task.holdNext || task.blocked === "held");

  return subs.map((sub) => {
    const repository = String(sub.repoIds?.[0] || project);
    const merged = phase === "merged";
    return {
      key: `${task.key}:${sub.id}`,
      task: task.key,
      title: task.title ?? task.key,
      subtask: sub.synthetic ? "default" : String(sub.title || sub.id),
      phase,
      project,
      repository,
      jira_url,
      pr: prUrlForSubtask(task, sub),
      activity: {
        state,
        since,
        reason:
          state === "hold"
            ? hold?.reason
            : state === "waiting"
              ? "Needs approval or input"
              : state === "working"
                ? "Agent working"
                : state === "error"
                  ? "Session error"
                  : null,
      },
      hold,
      sessions,
      kind,
      // Ledger cards are confirmed mine assignments (not a tracker scan).
      assigned: true,
      auto_dispatch: {
        enabled: !holdNext,
        available: true,
      },
      actions: merged
        ? []
        : [
            {
              id: "pause",
              label: holdNext ? "Resume" : "Pause",
              enabled: true,
              holdNext,
            },
          ],
      task_subtask_count: subs.length,
      updatedAt: task.updatedAt,
    };
  });
}

/**
 * Observer-shaped board payload: flat cards + column defs.
 */
export function subtasksPayload(tasks = listTasks()) {
  const cards = [];
  for (const task of tasks) {
    cards.push(...cardsFromTask(task));
  }
  return {
    columns: MINE_COLUMN_DEFS.map((c) => ({ ...c })),
    cards,
    generatedAt: new Date().toISOString(),
  };
}
