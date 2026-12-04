import {
  createGenerationGate,
  emptyChatModel,
  normalizeDecision,
  normalizeMessage,
} from "../lib/chat-contract.js";
import { apiJson } from "../lib/http.js";

const KIND = {
  jira_comment: "Tracker comment",
  pr_reply: "PR reply",
  mark_ready: "Ready for review",
  merge: "Merge",
};

function hudState(task) {
  if (!task) return "idle";
  if (task.fault || task.session?.status === "error") return "error";
  if ((task.pendingApprovals ?? []).length > 0 || task.blocked === "approval") {
    return "waiting";
  }
  if (
    task.session?.status === "running" ||
    task.badge === "running" ||
    (task.runs ?? []).some((r) => r.status === "running")
  ) {
    return "working";
  }
  if (task.holdNext || task.blocked === "held") return "paused";
  return "idle";
}

/**
 * Local manager chat adapter.
 * Resolves card.key → card.task → pipeline task. Does not invent remote-only features.
 */
export function createLocalChatClient({ boardClient, fetchPipeline } = {}) {
  const loadPipeline = fetchPipeline ?? (() => apiJson("/api/pipeline"));
  const gate = createGenerationGate();
  const listeners = new Set();
  let cardKey = null;
  let pipeline = { columns: {}, approvals: [] };
  let pipelineError = null;
  let model = emptyChatModel();

  function emit() {
    for (const fn of listeners) fn(model);
  }

  function findCard(key) {
    return boardClient?.getSnapshot()?.payload?.cards?.find((c) => c.key === key) ?? null;
  }

  function findTask(taskKey) {
    const phases = ["open", "implement", "verify", "maintain", "merged"];
    for (const phase of phases) {
      const hit = (pipeline.columns?.[phase] ?? []).find((t) => t.key === taskKey);
      if (hit) return { ...hit, phase };
    }
    return null;
  }

  function buildModel() {
    const token = gate.current();
    const base = emptyChatModel();
    base.draftKey = cardKey;
    base.capabilities.simulation = true;

    if (!cardKey) {
      model = base;
      return model;
    }

    const card = findCard(cardKey);
    // Queue may select a task id when the board has no matching card yet.
    const taskKey = card?.task ?? (findTask(cardKey) ? cardKey : null);
    const task = taskKey ? findTask(taskKey) : null;

    base.target = {
      cardKey,
      task: taskKey || card?.task || null,
      title: card?.title ?? task?.title ?? null,
      phase: card?.phase ?? task?.phase ?? null,
      project: card?.project ?? null,
      repository: card?.repository ?? null,
    };

    if (pipelineError && !task) {
      base.status = "error";
      base.error = pipelineError;
      model = base;
      return model;
    }

    if (!task) {
      base.status = "no_session";
      base.error = null;
      model = base;
      return model;
    }

    const sessionId = task.session?.agentId ?? task.session?.id ?? `local:${task.key}`;
    base.session = {
      id: sessionId,
      status: hudState(task),
      readOnly: false,
      agentId: task.session?.agentId ?? task.session?.id ?? null,
      deferred: task.lastDeferred ?? null,
    };
    base.status = "ready";
    base.messages = (task.transcript ?? [])
      .map((m, i) => normalizeMessage(m, i))
      .filter(Boolean);
    const pending = (pipeline.approvals ?? []).filter((a) => a.taskKey === task.key);
    base.decisions = pending
      .map((item) =>
        normalizeDecision({
          requestId: item.id,
          sessionId,
          kind: "workflow_approval",
          title: KIND[item.kind] ?? item.kind,
          body: item.draft,
          workflowKind: item.kind,
          taskKey: task.key,
        }),
      )
      .filter(Boolean);
    base.simulation = {
      taskKey: task.key,
      prs: task.prs ?? [],
    };
    base._gen = token;
    model = base;
    return model;
  }

  async function refreshPipeline() {
    try {
      const data = await loadPipeline();
      pipeline = {
        columns: data.columns ?? {},
        approvals: data.approvals ?? [],
      };
      pipelineError = null;
    } catch (err) {
      pipelineError = {
        code: err.code || "pipeline_unavailable",
        message: err.message || String(err),
      };
    }
  }

  return {
    kind: "local",
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getModel() {
      return model;
    },
    async selectCard(nextCardKey) {
      cardKey = nextCardKey || null;
      gate.bump();
      await refreshPipeline();
      buildModel();
      emit();
      return model;
    },
    async refresh() {
      const token = gate.current();
      await refreshPipeline();
      if (!gate.isCurrent(token)) return model;
      buildModel();
      emit();
      return model;
    },
    async loadOlder() {
      return model;
    },
    async sendMessage(text) {
      const card = findCard(cardKey);
      const taskKey = card?.task ?? (findTask(cardKey) ? cardKey : null);
      if (!taskKey) {
        throw new Error("No session for this card");
      }
      const token = gate.current();
      await apiJson(`/api/tasks/${encodeURIComponent(taskKey)}/message`, {
        method: "POST",
        body: { text },
      });
      if (!gate.isCurrent(token)) return model;
      await this.refresh();
      return model;
    },
    async respondDecision({ requestId, accept, text }) {
      const decision = model.decisions.find((d) => d.requestId === requestId);
      if (!decision) {
        return { ok: false, keptOpen: true, error: { code: "unknown_request", message: "Unknown decision" } };
      }
      const taskKey = decision.taskKey;
      if (!taskKey) {
        return { ok: false, keptOpen: true, error: { code: "unsupported", message: "Decision missing task" } };
      }
      if (decision.kind !== "workflow_approval") {
        return {
          ok: false,
          keptOpen: true,
          error: {
            code: "unsupported",
            message: "Local manager only supports workflow approvals",
          },
        };
      }
      const path = accept
        ? `/api/approvals/${encodeURIComponent(taskKey)}/${encodeURIComponent(requestId)}/accept`
        : `/api/approvals/${encodeURIComponent(taskKey)}/${encodeURIComponent(requestId)}/reject`;
      try {
        await apiJson(path, { method: "POST", body: text ? { text } : {} });
        await this.refresh();
        return { ok: true, keptOpen: false };
      } catch (err) {
        return {
          ok: false,
          keptOpen: true,
          requestId,
          error: { code: err.code || "decide_failed", message: err.message || String(err) },
        };
      }
    },
    async createSession() {
      return { ok: false, error: { code: "unsupported", message: "Create session is not available locally" } };
    },
    async resumeSession() {
      return { ok: false, error: { code: "unsupported", message: "Use Send to resume a local session" } };
    },
    async runSimulation(command, payload = {}) {
      if (command === "tick") {
        await apiJson("/api/tick", { method: "POST", body: {} });
      } else if (command === "mock-ci") {
        await apiJson(`/api/mock/prs/${encodeURIComponent(payload.id)}/ci`, {
          method: "POST",
          body: { ci: payload.ci },
        });
        await apiJson("/api/tick", { method: "POST", body: {} });
      } else if (command === "mock-comment") {
        await apiJson(`/api/mock/prs/${encodeURIComponent(payload.id)}/comment`, {
          method: "POST",
          body: { body: payload.body },
        });
        await apiJson("/api/tick", { method: "POST", body: {} });
      } else if (command === "mock-behind") {
        await apiJson(`/api/mock/prs/${encodeURIComponent(payload.id)}/behind`, {
          method: "POST",
          body: { behind: true },
        });
        await apiJson("/api/tick", { method: "POST", body: {} });
      } else if (command === "mock-approved") {
        await apiJson(`/api/mock/prs/${encodeURIComponent(payload.id)}/approved`, {
          method: "POST",
          body: { approved: true },
        });
        await apiJson("/api/tick", { method: "POST", body: {} });
      } else if (command === "mock-jira") {
        await apiJson(`/api/mock/issues/${encodeURIComponent(payload.key)}/comment`, {
          method: "POST",
          body: { body: payload.body },
        });
        await apiJson("/api/tick", { method: "POST", body: {} });
      } else {
        return { ok: false };
      }
      await this.refresh();
      return { ok: true };
    },
    disconnect() {},
  };
}
